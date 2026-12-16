use crate::router::{
    find_gguf_file_on_pc, list_local_openai_servers_with_client, probe_ollama_with_client,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::RwLock;
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::mpsc;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn hidden_tokio_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[derive(Debug, Clone, Default)]
pub struct ProviderKeys {
    pub openai: String,
    pub gemini: String,
    pub groq: String,
    pub openrouter: String,
    pub anthropic: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Default)]
pub struct CircuitBreakerMap {
    open_until: RwLock<HashMap<String, Instant>>,
}

impl CircuitBreakerMap {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_open(&self, provider: &str) -> bool {
        if let Ok(guard) = self.open_until.read() {
            if let Some(until) = guard.get(provider) {
                return Instant::now() < *until;
            }
        }
        false
    }

    pub fn trip(&self, provider: &str, cooldown: Duration) {
        if let Ok(mut guard) = self.open_until.write() {
            guard.insert(provider.to_string(), Instant::now() + cooldown);
        }
    }

    pub fn reset(&self, provider: &str) {
        if let Ok(mut guard) = self.open_until.write() {
            guard.remove(provider);
        }
    }
}

/// Normalizes model IDs across Offline Local, Free Keyless Cloud, and User API-Key Online providers.
pub fn normalize_to_free_or_local_model(raw: &str) -> Cow<'_, str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Cow::Borrowed("free:auto");
    }
    let lower = trimmed.to_ascii_lowercase();
    let allowed = lower.starts_with("ollama:")
        || lower.starts_with("local_server:")
        || lower.starts_with("lmstudio:")
        || lower.starts_with("gguf:")
        || lower.starts_with("free:")
        || lower.starts_with("opencode:")
        || lower.starts_with("openai:")
        || lower.starts_with("gemini:")
        || lower.starts_with("groq:")
        || lower.starts_with("openrouter:")
        || lower.starts_with("anthropic:");
    if allowed {
        Cow::Borrowed(trimmed)
    } else {
        Cow::Owned(format!("gguf:{trimmed}"))
    }
}

fn resolve_gguf_path(_base_dir: &Path, model_id: &str) -> Option<PathBuf> {
    find_gguf_file_on_pc(model_id)
}

async fn run_local_gguf_chat(
    base_dir: &Path,
    model_id: &str,
    messages: &[ChatMessage],
    image_data_url: Option<&str>,
) -> Result<String, String> {
    let gguf_path = resolve_gguf_path(base_dir, model_id)
        .ok_or_else(|| format!("لم يتم العثور على ملف الموديل على الجهاز: {model_id}"))?;

    let mmproj_path = if image_data_url.is_some() {
        gguf_path.parent().and_then(|dir| {
            std::fs::read_dir(dir).ok().and_then(|entries| {
                entries.flatten().map(|e| e.path()).find(|p| {
                    p.file_name()
                        .and_then(|s| s.to_str())
                        .map(|s| s.to_ascii_lowercase().starts_with("mmproj-") && s.to_ascii_lowercase().ends_with(".gguf"))
                        .unwrap_or(false)
                })
            })
        })
    } else {
        None
    };

    let py_script = r#"
import sys, json
from llama_cpp import Llama
req = json.loads(sys.stdin.read())
mmproj = req.get("mmproj_path")
img = req.get("image_data_url")
msgs = req["messages"]

if mmproj and img:
    from llama_cpp.llama_chat_format import MTMDChatHandler
    handler = MTMDChatHandler(clip_model_path=mmproj, verbose=False)
    llm = Llama(model_path=req["model_path"], chat_handler=handler, n_ctx=2048, n_threads=4, verbose=False)
    formatted = []
    for i, m in enumerate(msgs):
        if i == len(msgs) - 1 and m.get("role") == "user":
            txt = (m.get("content") or "").strip() or "Describe this image in detail."
            formatted.append({
                "role": "user",
                "content": [
                    {"type": "text", "text": txt},
                    {"type": "image_url", "image_url": {"url": img}},
                ],
            })
        else:
            formatted.append(m)
    res = llm.create_chat_completion(messages=formatted, max_tokens=512, temperature=0.3, repeat_penalty=1.15)
else:
    llm = Llama(model_path=req["model_path"], n_ctx=4096, n_threads=4, verbose=False)
    res = llm.create_chat_completion(messages=msgs, max_tokens=1536, temperature=0.5, repeat_penalty=1.15)

print(json.dumps({"content": res["choices"][0]["message"]["content"]}, ensure_ascii=False))
"#;

    let payload = json!({
        "model_path": gguf_path.to_string_lossy().to_string(),
        "mmproj_path": mmproj_path.map(|p| p.to_string_lossy().to_string()),
        "image_data_url": image_data_url,
        "messages": messages,
    })
    .to_string();

    let mut child = hidden_tokio_cmd("python")
        .args(["-c", py_script])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("تعذر تشغيل محرك GGUF المحلي: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(payload.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    let output = child
        .wait_with_output()
        .await
        .map_err(|e| format!("فشل تشغيل الموديل المحلي: {e}"))?;

    if !output.status.success() {
        let err_txt = String::from_utf8_lossy(&output.stderr);
        return Err(format!("خطأ في الموديل المحلي: {}", err_txt.trim()));
    }

    let out_str = String::from_utf8_lossy(&output.stdout);
    let last_line = out_str
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("");
    let parsed: Value = serde_json::from_str(last_line)
        .map_err(|_| format!("استجابة غير صالحة من الموديل المحلي: {}", out_str.trim()))?;
    Ok(parsed
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string())
}

async fn call_openai_compatible(
    client: &reqwest::Client,
    url: &str,
    api_key: Option<&str>,
    model: &str,
    messages: &[ChatMessage],
    extra_headers: &[(&str, &str)],
) -> Result<Value, String> {
    let mut req = client
        .post(url)
        .json(&json!({
            "model": model,
            "messages": messages,
            "stream": false
        }))
        .timeout(Duration::from_secs(45));
    if let Some(key) = api_key {
        if !key.trim().is_empty() {
            req = req.bearer_auth(key.trim());
        }
    }
    for (k, v) in extra_headers {
        req = req.header(*k, *v);
    }
    let resp = req.send().await.map_err(|e| format!("network error: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("HTTP {status}: {}", txt.chars().take(200).collect::<String>()));
    }
    let data: Value = resp.json().await.map_err(|e| e.to_string())?;
    let content = data
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if content.trim().is_empty() {
        return Err("Empty response from provider".to_string());
    }
    Ok(data)
}

async fn call_opencode_cli(model_id: &str, messages: &[ChatMessage]) -> Result<Value, String> {
    let oc_dir = std::env::temp_dir().join("momo2_oc_chat");
    let _ = tokio::fs::create_dir_all(&oc_dir).await;

    let mut prompt_parts: Vec<String> = Vec::new();
    let start_idx = messages.len().saturating_sub(8);
    for m in &messages[start_idx..] {
        let role_label = match m.role.as_str() {
            "system" => "System",
            "assistant" => "Assistant",
            _ => "User",
        };
        let content = m.content.trim();
        if !content.is_empty() {
            prompt_parts.push(format!("{role_label}: {content}"));
        }
    }
    let prompt = if prompt_parts.len() == 1 && messages.last().map(|m| m.role == "user").unwrap_or(false) {
        messages.last().map(|m| m.content.trim().to_string()).unwrap_or_default()
    } else {
        format!("{}\nAssistant:", prompt_parts.join("\n"))
    };

    let output = tokio::time::timeout(
        Duration::from_secs(60),
        hidden_tokio_cmd("cmd")
            .args([
                "/C",
                "opencode",
                "run",
                &prompt,
                "-m",
                model_id,
                "--standalone",
                "--format",
                "json",
            ])
            .current_dir(&oc_dir)
            .stdin(Stdio::null())
            .output(),
    )
    .await
    .map_err(|_| "انتهت مهلة OpenCode CLI (60 ثانية)".to_string())?
    .map_err(|e| format!("تعذر تشغيل OpenCode CLI: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut text_parts: Vec<String> = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
            if val.get("type").and_then(|v| v.as_str()) == Some("text") {
                if let Some(t) = val.pointer("/part/text").and_then(|v| v.as_str()) {
                    text_parts.push(t.to_string());
                }
            }
        }
    }

    let combined = text_parts.join("").trim().to_string();
    if !combined.is_empty() {
        return Ok(json!({
            "choices": [{ "message": { "role": "assistant", "content": combined } }]
        }));
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        return Err(if stderr.is_empty() {
            format!("OpenCode CLI exited with {}", output.status)
        } else {
            stderr.chars().take(240).collect()
        });
    }
    Err("OpenCode CLI لم يرجع نصاً".to_string())
}

fn parse_retry_after_secs(err: &str) -> Option<u64> {
    let lower = err.to_ascii_lowercase();
    let idx = lower.find("retry after ")?;
    let rest = &lower[idx + "retry after ".len()..];
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<u64>().ok()
}

async fn call_pollinations_raw(
    client: &reqwest::Client,
    model: &str,
    messages: &[ChatMessage],
) -> Result<Value, String> {
    let resp = client
        .post("https://text.pollinations.ai/")
        .header("Content-Type", "application/json")
        .header("User-Agent", "MOMO-2/2.1.0")
        .json(&json!({
            "model": model,
            "messages": messages,
            "private": true
        }))
        .timeout(Duration::from_secs(45))
        .send()
        .await
        .map_err(|e| format!("Pollinations raw error: {e}"))?;

    let status = resp.status();
    let txt = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("HTTP {status}: {}", txt.chars().take(240).collect::<String>()));
    }
    if txt.trim().is_empty() {
        return Err("Empty response from Pollinations".to_string());
    }
    Ok(json!({ "choices": [{ "message": { "role": "assistant", "content": txt } }] }))
}

async fn call_free_keyless_with_failover(
    client: &reqwest::Client,
    local_client: &reqwest::Client,
    breakers: &CircuitBreakerMap,
    base_dir: &Path,
    preferred: &str,
    messages: &[ChatMessage],
    ollama_url: &str,
    keys: &ProviderKeys,
) -> Result<Value, String> {
    let pref = preferred.trim_start_matches("free:").trim();

    // 1. Try installed OpenCode CLI first when using free:auto (fast, zero 45s IP limit)
    if pref.is_empty() || pref == "auto" {
        for oc_model in [
            "opencode/mimo-v2.6-flash-free",
            "opencode/deepseek-v4.1-flash-free",
            "opencode/big-pickle",
        ] {
            if let Ok(data) = call_opencode_cli(oc_model, messages).await {
                return Ok(data);
            }
        }
    }

    let mut candidates: Vec<&str> = Vec::new();
    if !pref.is_empty() && pref != "auto" && matches!(pref, "openai" | "openai-fast") {
        candidates.push(pref);
    }
    for m in ["openai", "openai-fast"] {
        if !candidates.contains(&m) {
            candidates.push(m);
        }
    }

    let mut last_err = String::new();
    let mut rate_limit_secs: Option<u64> = None;

    for model_name in &candidates {
        match call_openai_compatible(
            client,
            "https://text.pollinations.ai/openai",
            None,
            model_name,
            messages,
            &[],
        )
        .await
        {
            Ok(data) => return Ok(data),
            Err(e) => {
                if let Some(secs) = parse_retry_after_secs(&e) {
                    rate_limit_secs = Some(secs);
                }
                let _ = &e;
                last_err = e;
            }
        }
        match call_pollinations_raw(client, model_name, messages).await {
            Ok(data) => return Ok(data),
            Err(e) => {
                if let Some(secs) = parse_retry_after_secs(&e) {
                    rate_limit_secs = Some(secs);
                }
                last_err = e;
                if rate_limit_secs.is_some() {
                    break;
                }
            }
        }
    }

    // Try OpenCode Zen free keyless models as an independent backup provider
    for zen_model in ["mimo-v2.6-flash-free", "deepseek-v4.1-flash-free", "big-pickle"] {
        if let Ok(data) = call_openai_compatible(
            client,
            "https://opencode.ai/zen/v1/chat/completions",
            None,
            zen_model,
            messages,
            &[("User-Agent", "opencode/1.0")],
        )
        .await
        {
            return Ok(data);
        }
    }

    // Wait briefly and retry once if the free cooldown is short (<= 15s)
    if let Some(secs) = rate_limit_secs {
        if secs <= 15 {
            tokio::time::sleep(Duration::from_secs(secs + 1)).await;
            if let Ok(data) = call_openai_compatible(
                client,
                "https://text.pollinations.ai/openai",
                None,
                "openai",
                messages,
                &[],
            )
            .await
            {
                return Ok(data);
            }
            if let Ok(data) = call_pollinations_raw(client, "openai", messages).await {
                return Ok(data);
            }
        }
    }

    // Automatic fallback to any configured user API key if free tier is rate-limited
    let api_fallbacks: [(&str, &str); 5] = [
        ("groq", "groq:llama-3.3-70b-versatile"),
        ("gemini", "gemini:gemini-2.0-flash"),
        ("openrouter", "openrouter:meta-llama/llama-3.3-70b-instruct:free"),
        ("openai", "openai:gpt-4o-mini"),
        ("anthropic", "anthropic:claude-3-5-haiku-latest"),
    ];
    for (prov, fallback_model) in api_fallbacks {
        let has_key = match prov {
            "groq" => !keys.groq.trim().is_empty(),
            "gemini" => !keys.gemini.trim().is_empty(),
            "openrouter" => !keys.openrouter.trim().is_empty(),
            "openai" => !keys.openai.trim().is_empty(),
            "anthropic" => !keys.anthropic.trim().is_empty(),
            _ => false,
        };
        if has_key {
            if let Ok(data) = Box::pin(complete_single_provider(
                client,
                local_client,
                breakers,
                base_dir,
                fallback_model,
                messages,
                ollama_url,
                keys,
                None,
            ))
            .await
            {
                return Ok(data);
            }
        }
    }

    if let Some(secs) = rate_limit_secs {
        return Err(format!(
            "تم الوصول للحد المجاني المؤقت بدون مفتاح (رسالة كل 45 ثانية). انتظر {secs} ثانية وأعد المحاولة، أو أضف مفتاح API مجاني (Groq / Gemini) في الإعدادات أو ضع موديل محلي في مجلد models/."
        ));
    }

    Err(if last_err.is_empty() {
        "تعذر الاتصال بالموديل المجاني حالياً. حاول مرة أخرى بعد قليل أو أضف مفتاح API في الإعدادات.".to_string()
    } else {
        last_err
    })
}

/// Performs a single completion against Local, Free Keyless, or User API-Key Online providers.
#[allow(clippy::too_many_arguments)]
pub async fn complete_single_provider(
    client: &reqwest::Client,
    local_client: &reqwest::Client,
    breakers: &CircuitBreakerMap,
    base_dir: &Path,
    model: &str,
    messages: &[ChatMessage],
    ollama_url: &str,
    keys: &ProviderKeys,
    _tools: Option<&[Value]>,
) -> Result<Value, String> {
    if let Some(real_model) = model.strip_prefix("opencode:") {
        return call_opencode_cli(real_model, messages).await;
    }

    if model.starts_with("free:") {
        return call_free_keyless_with_failover(
            client,
            local_client,
            breakers,
            base_dir,
            model,
            messages,
            ollama_url,
            keys,
        )
        .await;
    }

    if let Some(real_model) = model.strip_prefix("openai:") {
        if keys.openai.trim().is_empty() {
            return Err("يرجى إضافة مفتاح OpenAI API في الإعدادات".to_string());
        }
        return call_openai_compatible(
            client,
            "https://api.openai.com/v1/chat/completions",
            Some(&keys.openai),
            real_model,
            messages,
            &[],
        )
        .await;
    }

    if let Some(real_model) = model.strip_prefix("groq:") {
        if keys.groq.trim().is_empty() {
            return Err("يرجى إضافة مفتاح Groq API في الإعدادات".to_string());
        }
        return call_openai_compatible(
            client,
            "https://api.groq.com/openai/v1/chat/completions",
            Some(&keys.groq),
            real_model,
            messages,
            &[],
        )
        .await;
    }

    if let Some(real_model) = model.strip_prefix("openrouter:") {
        if keys.openrouter.trim().is_empty() {
            return Err("يرجى إضافة مفتاح OpenRouter API في الإعدادات".to_string());
        }
        return call_openai_compatible(
            client,
            "https://openrouter.ai/api/v1/chat/completions",
            Some(&keys.openrouter),
            real_model,
            messages,
            &[("HTTP-Referer", "https://github.com/momoshworks/MOMO-2"), ("X-Title", "MOMO 2")],
        )
        .await;
    }

    if let Some(real_model) = model.strip_prefix("gemini:") {
        if keys.gemini.trim().is_empty() {
            return Err("يرجى إضافة مفتاح Google Gemini API في الإعدادات".to_string());
        }
        let url = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{real_model}:generateContent?key={}",
            keys.gemini.trim()
        );
        let contents: Vec<Value> = messages
            .iter()
            .map(|m| {
                json!({
                    "role": if m.role == "assistant" { "model" } else { "user" },
                    "parts": [{ "text": m.content }]
                })
            })
            .collect();
        let resp = client
            .post(&url)
            .json(&json!({ "contents": contents }))
            .timeout(Duration::from_secs(45))
            .send()
            .await
            .map_err(|e| format!("Gemini error: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Gemini HTTP {}", resp.status()));
        }
        let raw: Value = resp.json().await.map_err(|e| e.to_string())?;
        let text = raw
            .pointer("/candidates/0/content/parts/0/text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        return Ok(json!({ "choices": [{ "message": { "role": "assistant", "content": text } }] }));
    }

    if let Some(real_model) = model.strip_prefix("anthropic:") {
        if keys.anthropic.trim().is_empty() {
            return Err("يرجى إضافة مفتاح Anthropic API في الإعدادات".to_string());
        }
        let sys_msg: String = messages
            .iter()
            .filter(|m| m.role == "system")
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        let non_sys: Vec<Value> = messages
            .iter()
            .filter(|m| m.role != "system")
            .map(|m| json!({ "role": m.role, "content": m.content }))
            .collect();
        let resp = client
            .post("https://api.anthropic.com/v1/messages")
            .header("x-api-key", keys.anthropic.trim())
            .header("anthropic-version", "2023-06-01")
            .json(&json!({
                "model": real_model,
                "max_tokens": 2048,
                "system": sys_msg,
                "messages": non_sys
            }))
            .timeout(Duration::from_secs(45))
            .send()
            .await
            .map_err(|e| format!("Anthropic error: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Anthropic HTTP {}", resp.status()));
        }
        let raw: Value = resp.json().await.map_err(|e| e.to_string())?;
        let text = raw
            .pointer("/content/0/text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        return Ok(json!({ "choices": [{ "message": { "role": "assistant", "content": text } }] }));
    }
    if model.starts_with("ollama:") {
        let real_model = model.split_once(':').map(|(_, r)| r).unwrap_or("");
        let url = format!("{}/api/chat", ollama_url.trim_end_matches('/'));
        let resp = local_client
            .post(url)
            .json(&json!({
                "model": real_model,
                "messages": messages,
                "stream": false
            }))
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|e| format!("ollama error: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("ollama HTTP {}", resp.status()));
        }
        let raw: Value = resp.json().await.map_err(|e| e.to_string())?;
        let text = raw
            .get("message")
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
            .unwrap_or("")
            .to_string();
        return Ok(json!({
            "choices": [{ "message": { "role": "assistant", "content": text } }]
        }));
    }

    if model.starts_with("local_server:") || model.starts_with("lmstudio:") {
        let rest = model.split_once(':').map(|(_, r)| r).unwrap_or("");
        let (server_url, real_model) = if let Some((u, m)) = rest.split_once('|') {
            (u.trim(), m.trim())
        } else {
            ("http://127.0.0.1:1234/v1", rest)
        };
        let url = format!("{}/chat/completions", server_url.trim_end_matches('/'));
        let resp = local_client
            .post(url)
            .json(&json!({
                "model": real_model,
                "messages": messages,
                "stream": false
            }))
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|e| format!("local_server error: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("local_server HTTP {}", resp.status()));
        }
        let data: Value = resp.json().await.map_err(|e| e.to_string())?;
        return Ok(data);
    }

    if model.starts_with("gguf:") {
        let text = run_local_gguf_chat(base_dir, model, messages, None).await?;
        return Ok(json!({
            "choices": [{ "message": { "role": "assistant", "content": text } }]
        }));
    }

    Err(format!("Unsupported offline model target: {model}"))
}

/// Resolves an ordered candidate chain across 100% Offline Local engines only.
pub async fn resolve_candidate_chain(
    local_client: &reqwest::Client,
    requested_model: &str,
    ollama_url: &str,
    _keys: &ProviderKeys,
) -> Vec<String> {
    let norm = normalize_to_free_or_local_model(requested_model).into_owned();
    let mut chain = Vec::with_capacity(6);
    if !norm.is_empty() {
        chain.push(norm);
    }

    let (ollama_res, local_servers) = tokio::join!(
        probe_ollama_with_client(local_client, ollama_url),
        list_local_openai_servers_with_client(local_client)
    );
    if ollama_res.0 {
        for m in ollama_res.1 {
            if !chain.contains(&m.id) {
                chain.push(m.id);
            }
        }
    }
    for ls in local_servers {
        if !chain.contains(&ls.id) {
            chain.push(ls.id);
        }
    }
    if let Some(any_gguf) = find_gguf_file_on_pc("") {
        if let Some(fname) = any_gguf.file_name().and_then(|s| s.to_str()) {
            let id = format!("gguf:{}", fname.to_ascii_lowercase());
            if !chain.contains(&id) {
                chain.push(id);
            }
        }
    }
    chain
}

/// Streams chat response chunks into an `mpsc::Sender<String>` formatted as SSE `data: ...\n\n`.
#[allow(clippy::too_many_arguments)]
pub async fn stream_chat_sse(
    client: reqwest::Client,
    local_client: reqwest::Client,
    breakers: std::sync::Arc<CircuitBreakerMap>,
    base_dir: PathBuf,
    model: String,
    messages: Vec<ChatMessage>,
    ollama_url: String,
    keys: ProviderKeys,
    image_data_url: Option<String>,
    tx: mpsc::Sender<String>,
) {
    let norm = normalize_to_free_or_local_model(&model).into_owned();

    let result = if norm.is_empty() {
        let chain = resolve_candidate_chain(&local_client, "", &ollama_url, &keys).await;
        if let Some(first) = chain.first() {
            if first.starts_with("gguf:") {
                run_local_gguf_chat(&base_dir, first, &messages, image_data_url.as_deref())
                    .await
                    .map(|text| json!({ "choices": [{ "message": { "role": "assistant", "content": text } }] }))
            } else {
                complete_single_provider(&client, &local_client, &breakers, &base_dir, first, &messages, &ollama_url, &keys, None).await
            }
        } else {
            Err("لا توجد موديلات ذكاء اصطناعي مكتشفة على الجهاز. افتح الإعدادات ← النماذج لتنزيل Ollama أو إضافة موديل محلي.".to_string())
        }
    } else if norm.starts_with("gguf:") {
        match run_local_gguf_chat(&base_dir, &norm, &messages, image_data_url.as_deref()).await {
            Ok(text) => Ok(json!({ "choices": [{ "message": { "role": "assistant", "content": text } }] })),
            Err(gguf_err) => {
                let chain = resolve_candidate_chain(&local_client, &norm, &ollama_url, &keys).await;
                let mut fallback_res = Err(gguf_err);
                for cand in chain {
                    if cand.starts_with("ollama:") || cand.starts_with("local_server:") || cand.starts_with("lmstudio:") {
                        fallback_res = complete_single_provider(
                            &client,
                            &local_client,
                            &breakers,
                            &base_dir,
                            &cand,
                            &messages,
                            &ollama_url,
                            &keys,
                            None,
                        )
                        .await;
                        if fallback_res.is_ok() {
                            break;
                        }
                    }
                }
                fallback_res
            }
        }
    } else {
        complete_single_provider(
            &client,
            &local_client,
            &breakers,
            &base_dir,
            &norm,
            &messages,
            &ollama_url,
            &keys,
            None,
        )
        .await
    };

    match result {
        Ok(data) => {
            let text = data
                .pointer("/choices/0/message/content")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let _ = tx
                .send(format!("data: {}\n\n", json!({ "content": text })))
                .await;
        }
        Err(err) => {
            let _ = tx
                .send(format!(
                    "data: {}\n\n",
                    json!({ "content": format!("❌ تعذر الاستجابة من {norm}: {err}") })
                ))
                .await;
        }
    }
    let _ = tx.send("data: [DONE]\n\n".to_string()).await;
}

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

async fn call_free_keyless_with_failover(
    client: &reqwest::Client,
    breakers: &CircuitBreakerMap,
    preferred: &str,
    messages: &[ChatMessage],
) -> Result<Value, String> {
    let all_free = ["openai", "qwen-coder", "mistral", "deepseek", "llama"];
    let mut order: Vec<&str> = Vec::with_capacity(all_free.len());
    let pref = preferred.trim_start_matches("free:").trim();
    if !pref.is_empty() && pref != "auto" {
        order.push(pref);
    }
    for m in all_free {
        if !order.contains(&m) {
            order.push(m);
        }
    }

    let mut last_err = String::from("All free keyless providers failed");
    for model_name in order {
        let key = format!("free:{model_name}");
        if breakers.is_open(&key) {
            continue;
        }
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
            Ok(data) => {
                breakers.reset(&key);
                return Ok(data);
            }
            Err(e) => {
                breakers.trip(&key, Duration::from_secs(30));
                last_err = e;
            }
        }
    }
    Err(last_err)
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
    if model.starts_with("free:") {
        return call_free_keyless_with_failover(client, breakers, model, messages).await;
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

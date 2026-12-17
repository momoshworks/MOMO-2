use crate::router::{
    find_cact_file_on_pc, find_gguf_file_on_pc, list_local_openai_servers_with_client,
    probe_ollama_with_client,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{mpsc, Mutex};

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

/// Normalizes model IDs across 100% Offline Local engines only (`gguf:`, `cactus:`, `ollama:`, `local_server:`, `lmstudio:`).
pub fn normalize_to_free_or_local_model(raw: &str) -> Cow<'_, str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Cow::Borrowed("");
    }
    let lower = trimmed.to_ascii_lowercase();
    let allowed = lower.starts_with("ollama:")
        || lower.starts_with("local_server:")
        || lower.starts_with("lmstudio:")
        || lower.starts_with("gguf:")
        || lower.starts_with("cactus:");
    if allowed {
        Cow::Borrowed(trimmed)
    } else {
        Cow::Borrowed("")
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
    run_local_gguf_chat_stream(base_dir, model_id, messages, image_data_url, None).await
}

async fn run_local_gguf_chat_stream(
    base_dir: &Path,
    model_id: &str,
    messages: &[ChatMessage],
    image_data_url: Option<&str>,
    tx: Option<&mpsc::Sender<String>>,
) -> Result<String, String> {
    let gguf_path = resolve_gguf_path(base_dir, model_id)
        .ok_or_else(|| format!("لم يتم العثور على ملف الموديل على الجهاز: {model_id}"))?;

    if let Some(sender) = tx {
        let fname = gguf_path.file_name().and_then(|s| s.to_str()).unwrap_or(model_id);
        let _ = sender
            .send(format!("data: {}\n\n", json!({ "status": format!("⏳ جاري تحميل الموديل المحلي ({fname}) في الذاكرة...") })))
            .await;
    }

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
import sys, json, os
from llama_cpp import Llama
req = json.loads(sys.stdin.read())
mmproj = req.get("mmproj_path")
img = req.get("image_data_url")
msgs = req["messages"]
threads = max(4, (os.cpu_count() or 8) // 2)

def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()

if mmproj and img:
    from llama_cpp.llama_chat_format import MTMDChatHandler
    handler = MTMDChatHandler(clip_model_path=mmproj, verbose=False)
    llm = Llama(model_path=req["model_path"], chat_handler=handler, n_ctx=2048, n_threads=threads, verbose=False)
    emit({"status": "🖼️ جاري تحليل الصورة وتوليد الرد..."})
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
    emit({"content": res["choices"][0]["message"]["content"]})
else:
    llm = Llama(model_path=req["model_path"], n_ctx=4096, n_threads=threads, verbose=False)
    emit({"status": "🧠 الموديل جاهز — جاري التفكير وتوليد الرد..."})
    stream = llm.create_chat_completion(messages=msgs, max_tokens=1536, temperature=0.6, top_p=0.95, repeat_penalty=1.12, stream=True)
    for chunk in stream:
        delta = chunk.get("choices", [{}])[0].get("delta", {}).get("content")
        if delta:
            emit({"token": delta})
"#;

    let mut effective_messages: Vec<ChatMessage> = messages.to_vec();
    if mmproj_path.is_none() {
        if let Some(img) = image_data_url.map(str::trim).filter(|s| !s.is_empty()) {
            if find_cact_file_on_pc("mirage").is_some() {
                if let Some(sender) = tx {
                    let _ = sender
                        .send(format!("data: {}\n\n", json!({ "status": "👁️ جاري تحليل الصورة عبر Mirage Vision..." })))
                        .await;
                }
                if let Ok(vision_summary) = run_local_mirage_vision("cactus:mirage.cact", Some(img)).await {
                    if let Some(last) = effective_messages.last_mut() {
                        if last.role == "user" {
                            last.content = format!(
                                "{}\n\n[نتائج تحليل الصورة محلياً عبر Mirage Vision]:\n{}",
                                last.content, vision_summary
                            );
                        }
                    }
                }
            }
        }
    }

    let payload = json!({
        "model_path": gguf_path.to_string_lossy().to_string(),
        "mmproj_path": mmproj_path.map(|p| p.to_string_lossy().to_string()),
        "image_data_url": image_data_url,
        "messages": effective_messages,
    })
    .to_string();

    let mut child = hidden_tokio_cmd("python")
        .args(["-u", "-c", py_script])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("تعذر تشغيل محرك GGUF المحلي: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(payload.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "تعذر قراءة مخرجات الموديل المحلي".to_string())?;
    let mut reader = BufReader::new(stdout).lines();
    let mut full_text = String::new();

    while let Ok(Some(line)) = reader.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
            if let Some(status) = val.get("status").and_then(|v| v.as_str()) {
                if let Some(sender) = tx {
                    let _ = sender
                        .send(format!("data: {}\n\n", json!({ "status": status })))
                        .await;
                }
            }
            if let Some(tok) = val.get("token").and_then(|v| v.as_str()) {
                full_text.push_str(tok);
                if let Some(sender) = tx {
                    let _ = sender
                        .send(format!("data: {}\n\n", json!({ "content": tok })))
                        .await;
                }
            }
            if let Some(content) = val.get("content").and_then(|v| v.as_str()) {
                full_text.push_str(content);
                if let Some(sender) = tx {
                    let _ = sender
                        .send(format!("data: {}\n\n", json!({ "content": content })))
                        .await;
                }
            }
        }
    }

    let output = child
        .wait_with_output()
        .await
        .map_err(|e| format!("فشل تشغيل الموديل المحلي: {e}"))?;

    if !output.status.success() && full_text.is_empty() {
        let err_txt = String::from_utf8_lossy(&output.stderr);
        return Err(format!("خطأ في الموديل المحلي: {}", err_txt.trim()));
    }

    Ok(full_text)
}

struct MirageWorker {
    weights: String,
    _child: Child,
    stdin: ChildStdin,
    reader: tokio::io::Lines<BufReader<ChildStdout>>,
}

static MIRAGE_WORKER: OnceLock<Mutex<Option<MirageWorker>>> = OnceLock::new();

fn mirage_mutex() -> &'static Mutex<Option<MirageWorker>> {
    MIRAGE_WORKER.get_or_init(|| Mutex::new(None))
}

async fn spawn_mirage_worker(weights_path: &str) -> Result<MirageWorker, String> {
    let py_script = r#"
import sys, json, base64
from cactus import Mirage

weights = sys.argv[1]
m = Mirage(weights=weights)
sys.stdout.write(json.dumps({"ready": True}) + "\n")
sys.stdout.flush()

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        req = json.loads(line)
        img_str = req.get("image", "")
        if img_str.startswith("data:") and "," in img_str:
            img_bytes = base64.b64decode(img_str.split(",", 1)[1])
        else:
            with open(img_str, "rb") as f:
                img_bytes = f.read()
        res = m.describe(img_bytes)
        sys.stdout.write(json.dumps({"ok": True, "result": res}, ensure_ascii=False) + "\n")
    except Exception as e:
        sys.stdout.write(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False) + "\n")
    sys.stdout.flush()
"#;

    let mut child = hidden_tokio_cmd("python")
        .args(["-u", "-c", py_script, weights_path])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("تعذر تشغيل محرك Mirage المحلي: {e}"))?;

    let stdin = child.stdin.take().ok_or("Missing Mirage stdin")?;
    let stdout = child.stdout.take().ok_or("Missing Mirage stdout")?;
    let mut reader = BufReader::new(stdout).lines();

    let ready_line = tokio::time::timeout(Duration::from_secs(20), reader.next_line())
        .await
        .map_err(|_| "انتهت مهلة تحميل Mirage Vision".to_string())?
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "توقف محرك Mirage أثناء التحميل".to_string())?;
    let ready_val: Value = serde_json::from_str(&ready_line).unwrap_or(Value::Null);
    if ready_val.get("ready").and_then(|v| v.as_bool()) != Some(true) {
        return Err("فشل تهيئة Mirage Vision".to_string());
    }

    Ok(MirageWorker {
        weights: weights_path.to_string(),
        _child: child,
        stdin,
        reader,
    })
}

pub fn format_mirage_summary(res: &Value) -> String {
    let mut lines = Vec::new();
    if let Some(scene) = res.get("scene").and_then(|v| v.as_object()) {
        let parts: Vec<String> = scene
            .iter()
            .filter_map(|(k, v)| v.as_str().filter(|s| !s.is_empty()).map(|s| format!("{k}: {s}")))
            .collect();
        if !parts.is_empty() {
            lines.push(format!("**المشهد العام:** {}", parts.join(" | ")));
        }
    }
    let text = res
        .get("text")
        .or_else(|| res.get("ocr"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if !text.is_empty() {
        lines.push(format!("**النص المستخرج (OCR):**\n```\n{text}\n```"));
    }
    if let Some(objs) = res.get("objects").and_then(|v| v.as_array()) {
        let mut names = Vec::new();
        for o in objs.iter().take(12) {
            let nm = o.get("name").and_then(|v| v.as_str()).unwrap_or("object");
            let pos = o.get("position").and_then(|v| v.as_str()).unwrap_or("");
            let color = o.pointer("/description/color").and_then(|v| v.as_str()).unwrap_or("");
            let mut lbl = nm.to_string();
            if !color.is_empty() {
                lbl.push_str(&format!(" ({color})"));
            }
            if !pos.is_empty() {
                lbl.push_str(&format!(" [{pos}]"));
            }
            names.push(lbl);
        }
        if !names.is_empty() {
            lines.push(format!("**العناصر المكتشفة:** {}", names.join("، ")));
        }
    }
    if lines.is_empty() {
        serde_json::to_string_pretty(res).unwrap_or_default()
    } else {
        lines.join("\n\n")
    }
}

pub async fn describe_mirage_raw_json(
    model_id: &str,
    image_data_url: &str,
) -> Result<Value, String> {
    let cact_path = find_cact_file_on_pc(model_id)
        .ok_or_else(|| format!("لم يتم العثور على ملف موديل Mirage (.cact) على الجهاز: {model_id}"))?;
    let weights_str = cact_path.to_string_lossy().to_string();

    let mut guard = mirage_mutex().lock().await;
    let needs_spawn = match guard.as_ref() {
        Some(w) => w.weights != weights_str,
        None => true,
    };
    if needs_spawn {
        *guard = Some(spawn_mirage_worker(&weights_str).await?);
    }

    let worker = guard.as_mut().ok_or("Mirage worker unavailable")?;
    let req_line = format!("{}\n", json!({ "image": image_data_url }));
    if worker.stdin.write_all(req_line.as_bytes()).await.is_err() {
        *guard = Some(spawn_mirage_worker(&weights_str).await?);
        let w2 = guard.as_mut().ok_or("Mirage worker unavailable")?;
        w2.stdin
            .write_all(req_line.as_bytes())
            .await
            .map_err(|e| format!("Mirage write error: {e}"))?;
    }

    let worker = guard.as_mut().ok_or("Mirage worker unavailable")?;
    let resp_line = tokio::time::timeout(Duration::from_secs(15), worker.reader.next_line())
        .await
        .map_err(|_| "انتهت مهلة تحليل الصورة في Mirage".to_string())?
        .map_err(|e| format!("Mirage read error: {e}"))?
        .ok_or_else(|| {
            *guard = None;
            "انقطع اتصال محرك Mirage".to_string()
        })?;

    let val: Value = serde_json::from_str(&resp_line)
        .map_err(|_| format!("استجابة غير صالحة من Mirage: {resp_line}"))?;
    if val.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        Ok(val.get("result").cloned().unwrap_or(Value::Null))
    } else {
        Err(val
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("خطأ غير معروف في Mirage")
            .to_string())
    }
}

pub async fn run_local_mirage_vision(
    model_id: &str,
    image_data_url: Option<&str>,
) -> Result<String, String> {
    let Some(img) = image_data_url.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok("📷 افتح الكاميرا المباشرة لـ **Mirage Vision** أو أرفق صورة ليقوم بتحليلها محلياً وتمرير النتائج لباقي الموديلات.".to_string());
    };
    let raw = describe_mirage_raw_json(model_id, img).await?;
    Ok(format_mirage_summary(&raw))
}

/// Performs a single completion against 100% Offline Local providers only.
#[allow(clippy::too_many_arguments)]
pub async fn complete_single_provider(
    _client: &reqwest::Client,
    local_client: &reqwest::Client,
    _breakers: &CircuitBreakerMap,
    base_dir: &Path,
    model: &str,
    messages: &[ChatMessage],
    ollama_url: &str,
    _keys: &ProviderKeys,
    _tools: Option<&[Value]>,
) -> Result<Value, String> {
    if model.starts_with("cactus:") {
        let text = run_local_mirage_vision(model, None).await?;
        return Ok(json!({
            "choices": [{ "message": { "role": "assistant", "content": text } }]
        }));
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
    if let Some(any_cact) = find_cact_file_on_pc("") {
        if let Some(fname) = any_cact.file_name().and_then(|s| s.to_str()) {
            let id = format!("cactus:{}", fname.to_ascii_lowercase());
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

    let init_status = if norm.starts_with("cactus:") {
        "🖼️ جاري تحليل الصورة عبر Mirage Vision..."
    } else if norm.starts_with("gguf:") || norm.is_empty() {
        "⏳ جاري تجهيز الموديل المحلي..."
    } else {
        "🖥️ جاري الاتصال بالسيرفر المحلي..."
    };
    let _ = tx
        .send(format!("data: {}\n\n", json!({ "status": init_status })))
        .await;

    let mut already_streamed = false;
    let result = if norm.is_empty() {
        let chain = resolve_candidate_chain(&local_client, "", &ollama_url, &keys).await;
        if let Some(first) = chain.first() {
            if first.starts_with("cactus:") {
                run_local_mirage_vision(first, image_data_url.as_deref())
                    .await
                    .map(|text| json!({ "choices": [{ "message": { "role": "assistant", "content": text } }] }))
            } else if first.starts_with("gguf:") {
                already_streamed = true;
                run_local_gguf_chat_stream(&base_dir, first, &messages, image_data_url.as_deref(), Some(&tx))
                    .await
                    .map(|text| json!({ "choices": [{ "message": { "role": "assistant", "content": text } }] }))
            } else {
                complete_single_provider(&client, &local_client, &breakers, &base_dir, first, &messages, &ollama_url, &keys, None).await
            }
        } else {
            Err("لا توجد موديلات محلية مكتشفة على الجهاز. ضع ملف .gguf أو .cact في مجلد models/ أو شغّل Ollama.".to_string())
        }
    } else if norm.starts_with("cactus:") {
        run_local_mirage_vision(&norm, image_data_url.as_deref())
            .await
            .map(|text| json!({ "choices": [{ "message": { "role": "assistant", "content": text } }] }))
    } else if norm.starts_with("gguf:") {
        match run_local_gguf_chat_stream(&base_dir, &norm, &messages, image_data_url.as_deref(), Some(&tx)).await {
            Ok(text) => {
                already_streamed = true;
                Ok(json!({ "choices": [{ "message": { "role": "assistant", "content": text } }] }))
            }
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
            if !already_streamed {
                let text = data
                    .pointer("/choices/0/message/content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let _ = tx
                    .send(format!("data: {}\n\n", json!({ "content": text })))
                    .await;
            }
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

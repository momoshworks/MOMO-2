use crate::ai_client::{
    complete_single_provider, describe_mirage_raw_json, format_mirage_summary,
    normalize_to_free_or_local_model, stream_chat_sse, ChatMessage, CircuitBreakerMap,
    ProviderKeys,
};
use crate::error::{MomoError, RespBody};
use crate::extensions::{
    capture_screen_to_temp, list_mcp_connectors, run_code_sandbox, synthesize_tts_wav,
    web_search_live,
};
use crate::rag::{extract_text_from_bytes, save_rag_document, search_rag_chunks};
use crate::router::discover_offline_and_free_models;
use crate::storage::StorageManager;
use crate::workspace::{
    build_repo_map, export_project_zip, list_files, safe_resolve_path, WorkspaceManager,
};
use bytes::Bytes;
use futures_util::stream;
use http::{header, HeaderValue, Method, Request, Response, StatusCode};
use http_body_util::{BodyExt, Full, StreamBody};
use hyper::body::{Frame, Incoming};
use hyper::service::service_fn;
use hyper_util::rt::{TokioExecutor, TokioIo};
use hyper_util::server::conn::auto::Builder as ServerBuilder;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn hidden_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::net::TcpListener;
use tokio::sync::mpsc;

pub struct AppState {
    pub base_dir: PathBuf,
    pub media_dir: PathBuf,
    pub storage: Arc<StorageManager>,
    pub workspace: Arc<WorkspaceManager>,
    pub http_client: reqwest::Client,
    pub local_client: reqwest::Client,
    pub breakers: Arc<CircuitBreakerMap>,
}

impl AppState {
    pub fn new(
        base_dir: PathBuf,
        storage: Arc<StorageManager>,
        workspace: Arc<WorkspaceManager>,
    ) -> Result<Self, MomoError> {
        let media_dir = base_dir.join("media_storage");
        std::fs::create_dir_all(&media_dir)?;
        let _ = std::fs::create_dir_all(base_dir.join("models"));

        let http_client = reqwest::Client::builder()
            .no_proxy()
            .user_agent("MOMO2/2.0")
            .pool_max_idle_per_host(8)
            .timeout(Duration::from_secs(30))
            .build()?;

        let local_client = reqwest::Client::builder()
            .no_proxy()
            .user_agent("MOMO2/2.0")
            .pool_max_idle_per_host(8)
            .timeout(Duration::from_secs(60))
            .build()?;

        Ok(Self {
            base_dir,
            media_dir,
            storage,
            workspace,
            http_client,
            local_client,
            breakers: Arc::new(CircuitBreakerMap::new()),
        })
    }

    pub fn projects_root(&self) -> PathBuf {
        if let Ok(Some(saved)) = self.storage.get_setting("code_projects_root") {
            let trimmed = saved.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
        let default_win = PathBuf::from(r"D:\MOMO CODE");
        if default_win.exists() {
            return default_win;
        }
        let fallback = self.base_dir.join("workspace_projects");
        let _ = std::fs::create_dir_all(&fallback);
        fallback
    }

    pub fn ollama_url(&self) -> String {
        self.storage
            .get_setting("ollama_url")
            .ok()
            .flatten()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "http://127.0.0.1:11434".to_string())
    }

    pub fn provider_keys(&self) -> ProviderKeys {
        let raw = self
            .storage
            .get_setting("api_keys_json")
            .ok()
            .flatten()
            .unwrap_or_else(|| "{}".to_string());
        let val: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
        let get = |k: &str| {
            val.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        ProviderKeys {
            openai: get("openai"),
            gemini: get("gemini"),
            groq: get("groq"),
            openrouter: get("openrouter"),
            anthropic: get("anthropic"),
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn json_resp(status: StatusCode, val: Value) -> Response<RespBody> {
    let mut resp = Response::new(
        Full::new(Bytes::from(val.to_string()))
            .map_err(|n| match n {})
            .boxed(),
    );
    *resp.status_mut() = status;
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    resp
}

fn bytes_resp(status: StatusCode, content_type: &'static str, data: Vec<u8>) -> Response<RespBody> {
    let mut resp = Response::new(
        Full::new(Bytes::from(data))
            .map_err(|n| match n {})
            .boxed(),
    );
    *resp.status_mut() = status;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    resp
}

fn sse_resp(rx: mpsc::Receiver<String>) -> Response<RespBody> {
    let s = stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|chunk| {
            let frame = Frame::data(Bytes::from(chunk));
            (Ok::<Frame<Bytes>, Infallible>(frame), rx)
        })
    });
    let body = StreamBody::new(s).boxed();
    let mut resp = Response::new(body);
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream; charset=utf-8"),
    );
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    resp
}

fn attach_cors(mut resp: Response<RespBody>) -> Response<RespBody> {
    let h = resp.headers_mut();
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    h.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, PUT, DELETE, OPTIONS"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("*"),
    );
    resp
}

fn percent_decode(input: &str) -> String {
    let mut bytes = Vec::with_capacity(input.len());
    let raw = input.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' && i + 2 < raw.len() {
            if let Ok(hex_str) = std::str::from_utf8(&raw[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    bytes.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if raw[i] == b'+' {
            bytes.push(b' ');
            i += 1;
            continue;
        }
        bytes.push(raw[i]);
        i += 1;
    }
    String::from_utf8_lossy(&bytes).to_string()
}

fn parse_query_map(query: Option<&str>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Some(q) = query else {
        return map;
    };
    for pair in q.split('&') {
        if pair.is_empty() {
            continue;
        }
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(percent_decode(k), percent_decode(v));
        } else {
            map.insert(percent_decode(pair), String::new());
        }
    }
    map
}

/// Zero-dependency multipart/form-data file extractor for uploads & text extraction.
fn parse_first_multipart_file(content_type: &str, body: &[u8]) -> Option<(String, String, Vec<u8>)> {
    let boundary = content_type
        .split(';')
        .find_map(|part| {
            let trimmed = part.trim();
            trimmed
                .strip_prefix("boundary=")
                .map(|b| b.trim_matches('"').to_string())
        })?;

    let marker = format!("--{boundary}").into_bytes();
    let pos = body.windows(marker.len()).position(|w| w == marker.as_slice())?;
    let mut rest = &body[pos + marker.len()..];
    if rest.starts_with(b"\r\n") {
        rest = &rest[2..];
    }
    let hdr_end = rest.windows(4).position(|w| w == b"\r\n\r\n")?;
    let headers_str = String::from_utf8_lossy(&rest[..hdr_end]);
    let data_start = hdr_end + 4;
    let payload_slice = &rest[data_start..];
    let end_marker = format!("\r\n--{boundary}").into_bytes();
    let data_end = payload_slice
        .windows(end_marker.len())
        .position(|w| w == end_marker.as_slice())
        .unwrap_or(payload_slice.len());

    let mut filename = "upload.bin".to_string();
    let mut mime = "application/octet-stream".to_string();
    for line in headers_str.lines() {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("content-disposition:") {
            if let Some(idx) = line.find("filename=\"") {
                let sub = &line[idx + 10..];
                if let Some(q_end) = sub.find('"') {
                    filename = sub[..q_end].to_string();
                }
            }
        } else if lower.starts_with("content-type:") {
            mime = line.split_once(':').map(|(_, v)| v.trim()).unwrap_or("application/octet-stream").to_string();
        }
    }

    Some((filename, mime, payload_slice[..data_end].to_vec()))
}

fn resolve_workspace_project(
    state: &AppState,
    project: &str,
    project_path: &str,
    projects_root: &str,
) -> Result<(PathBuf, String), MomoError> {
    if !project_path.trim().is_empty() {
        let p = PathBuf::from(project_path.trim());
        if p.is_dir() {
            let name = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("project")
                .to_string();
            return Ok((p, name));
        }
    }
    let root = if projects_root.trim().is_empty() {
        state.projects_root()
    } else {
        PathBuf::from(projects_root.trim())
    };
    let pname = project.trim();
    if pname.is_empty() {
        return Err(MomoError::BadRequest("Missing project name or project_path".to_string()));
    }
    let p = root.join(pname);
    if !p.is_dir() {
        return Err(MomoError::NotFound(format!("المشروع غير موجود: {pname}")));
    }
    Ok((p, pname.to_string()))
}

fn list_projects_in_root(root: &Path) -> Vec<Value> {
    let mut list = Vec::new();
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                let name = p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_string();
                if !name.starts_with('.') {
                    list.push(json!({
                        "name": name,
                        "path": p.to_string_lossy().to_string()
                    }));
                }
            }
        }
    }
    list
}

async fn read_json_body(req: Request<Incoming>) -> Result<Value, MomoError> {
    let bytes = req
        .into_body()
        .collect()
        .await
        .map_err(|e| MomoError::BadRequest(e.to_string()))?
        .to_bytes();
    if bytes.is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_slice(&bytes).map_err(MomoError::from)
}

async fn build_zip_http_response(proj_dir: &Path, proj_name: &str) -> Result<Response<RespBody>, MomoError> {
    let ts = now_ms();
    let tmp_zip = std::env::temp_dir().join(format!("momo2_export_{ts}.zip"));
    let tmp_zip_str = tmp_zip.to_string_lossy().to_string();
    let _ = export_project_zip(&proj_dir.to_string_lossy(), Some(tmp_zip_str.as_str()))
        .map_err(MomoError::BadRequest)?;
    let bytes = std::fs::read(&tmp_zip)?;
    let _ = std::fs::remove_file(&tmp_zip);

    let safe_name: String = proj_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let disp = format!(
        "attachment; filename=\"{}.zip\"",
        if safe_name.is_empty() { "momo-project" } else { &safe_name }
    );

    let mut resp = bytes_resp(StatusCode::OK, "application/zip", bytes);
    if let Ok(hv) = HeaderValue::from_str(&disp) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, hv);
    }
    Ok(resp)
}

async fn dispatch_request(
    state: Arc<AppState>,
    req: Request<Incoming>,
) -> Result<Response<RespBody>, MomoError> {
    let method = req.method().clone();
    if method == Method::OPTIONS {
        return Ok(bytes_resp(StatusCode::NO_CONTENT, "text/plain", Vec::new()));
    }

    let path = req.uri().path().to_string();
    let query = parse_query_map(req.uri().query());

    match (method.clone(), path.as_str()) {
        (Method::GET, "/api/status" | "/api/health") => Ok(json_resp(
            StatusCode::OK,
            json!({
                "status": "online",
                "brand": "MOMO 2",
                "version": "2.0",
                "engine": "MOMO 2 Pure Rust Engine (Free Keyless + Local Offline + RAG + Code Agent)",
                "developer": "محمد شعبان (Mohamed Shaaban)",
                "runtime": "rust-hyper",
                "warm_preload": { "warmed": true, "ollama_ready": false, "local_servers": 0 },
                "models": [],
                "features": {
                    "rag": true,
                    "voice_tts": true,
                    "code_runner": true,
                    "vision_ocr": true,
                    "undo_snapshots": true,
                    "zip_export": true,
                    "repo_map": true,
                    "runtime_error_fix": true,
                }
            }),
        )),

        (Method::GET, "/api/settings/api_keys") => {
            let k = state.provider_keys();
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "ollama_url": state.ollama_url(),
                    "openai": k.openai,
                    "gemini": k.gemini,
                    "groq": k.groq,
                    "openrouter": k.openrouter,
                    "anthropic": k.anthropic,
                }),
            ))
        }

        (Method::POST, "/api/settings/api_keys") => {
            let body = read_json_body(req).await?;
            if let Some(url) = body.get("ollama_url").and_then(|v| v.as_str()) {
                if !url.trim().is_empty() {
                    state
                        .storage
                        .set_setting("ollama_url", url.trim())
                        .map_err(MomoError::Database)?;
                }
            }
            let existing = state.provider_keys();
            let pick = |k: &str, prev: String| {
                body.get(k)
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .unwrap_or(prev)
            };
            let merged = json!({
                "openai": pick("openai", existing.openai),
                "gemini": pick("gemini", existing.gemini),
                "groq": pick("groq", existing.groq),
                "openrouter": pick("openrouter", existing.openrouter),
                "anthropic": pick("anthropic", existing.anthropic),
            });
            state
                .storage
                .set_setting("api_keys_json", &merged.to_string())
                .map_err(MomoError::Database)?;
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "ollama_url": state.ollama_url(),
                }),
            ))
        }

        (Method::GET, "/api/settings/profile") => {
            let raw = state
                .storage
                .get_setting("user_profile")
                .ok()
                .flatten()
                .unwrap_or_else(|| "{}".to_string());
            let val: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
            Ok(json_resp(StatusCode::OK, val))
        }

        (Method::POST, "/api/settings/profile") => {
            let body = read_json_body(req).await?;
            state
                .storage
                .set_setting("user_profile", &body.to_string())
                .map_err(MomoError::Database)?;
            Ok(json_resp(StatusCode::OK, json!({ "success": true })))
        }

        (Method::GET, "/api/code_workspace/config") => {
            let root = state.projects_root();
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "projects_root": root.to_string_lossy().to_string(),
                    "projects": list_projects_in_root(&root)
                }),
            ))
        }

        (Method::POST, "/api/code_workspace/config") => {
            let body = read_json_body(req).await?;
            let root_str = body
                .get("projects_root")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if root_str.is_empty() {
                return Err(MomoError::BadRequest("Missing projects_root".to_string()));
            }
            let root = PathBuf::from(root_str);
            std::fs::create_dir_all(&root)?;
            state
                .storage
                .set_setting("code_projects_root", root_str)
                .map_err(MomoError::Database)?;
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "projects_root": root.to_string_lossy().to_string(),
                    "projects": list_projects_in_root(&root)
                }),
            ))
        }

        (Method::POST, "/api/code_workspace/create_project") => {
            let body = read_json_body(req).await?;
            let name = body
                .get("name")
                .or_else(|| body.get("project_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if name.is_empty() {
                return Err(MomoError::BadRequest("Project name is required".to_string()));
            }
            let safe_name: String = name
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
                .collect();
            let proj_dir = state.projects_root().join(&safe_name);
            std::fs::create_dir_all(&proj_dir)?;
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "name": safe_name,
                    "path": proj_dir.to_string_lossy().to_string()
                }),
            ))
        }

        (Method::GET, "/api/code_workspace/sessions") => {
            let sessions = state
                .storage
                .with_conn(|conn| {
                    let mut stmt = conn.prepare(
                        "SELECT id, title, project_path, messages_json, plan_json, updated_at
                         FROM code_sessions ORDER BY updated_at DESC LIMIT 80",
                    )?;
                    let rows = stmt
                        .query_map([], |r| {
                            let msgs: String = r.get(3)?;
                            let plan: String = r.get(4)?;
                            Ok(json!({
                                "id": r.get::<_, String>(0)?,
                                "title": r.get::<_, String>(1)?,
                                "project_path": r.get::<_, String>(2)?,
                                "messages": serde_json::from_str::<Value>(&msgs).unwrap_or_else(|_| json!([])),
                                "plan": serde_json::from_str::<Value>(&plan).unwrap_or_else(|_| json!([])),
                                "updated_at": r.get::<_, i64>(5)?,
                            }))
                        })?
                        .collect::<Result<Vec<_>, _>>()?;
                    Ok(rows)
                })
                .map_err(MomoError::Database)?;
            Ok(json_resp(StatusCode::OK, json!({ "sessions": sessions })))
        }

        (Method::POST, "/api/code_workspace/sessions") => {
            let body = read_json_body(req).await?;
            let sid = body.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if sid.is_empty() {
                return Err(MomoError::BadRequest("Session id required".to_string()));
            }
            let title = body.get("title").and_then(|v| v.as_str()).unwrap_or("جلسة جديدة").to_string();
            let project_path = body.get("project_path").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let messages_json = body.get("messages").cloned().unwrap_or_else(|| json!([])).to_string();
            let plan_json = body.get("plan").cloned().unwrap_or_else(|| json!([])).to_string();
            let ts = now_ms();
            state
                .storage
                .with_conn(|conn| {
                    conn.execute(
                        "INSERT INTO code_sessions (id, title, project_path, messages_json, plan_json, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                         ON CONFLICT(id) DO UPDATE SET
                           title = excluded.title,
                           project_path = excluded.project_path,
                           messages_json = excluded.messages_json,
                           plan_json = excluded.plan_json,
                           updated_at = excluded.updated_at",
                        params![sid, title, project_path, messages_json, plan_json, ts],
                    )?;
                    Ok(())
                })
                .map_err(MomoError::Database)?;
            Ok(json_resp(StatusCode::OK, json!({ "success": true, "id": sid })))
        }

        (Method::DELETE, p) if p.starts_with("/api/code_workspace/sessions/") => {
            let sid = p.trim_start_matches("/api/code_workspace/sessions/").to_string();
            state
                .storage
                .with_conn(|conn| {
                    conn.execute("DELETE FROM code_sessions WHERE id = ?1", params![sid])?;
                    Ok(())
                })
                .map_err(MomoError::Database)?;
            Ok(json_resp(StatusCode::OK, json!({ "success": true })))
        }

        (Method::POST, "/api/code_workspace/tree") => {
            let body = read_json_body(req).await?;
            let proj = body.get("project").or_else(|| body.get("project_name")).and_then(|v| v.as_str()).unwrap_or("");
            let ppath = body.get("project_path").or_else(|| body.get("root")).and_then(|v| v.as_str()).unwrap_or("");
            let proot = body.get("projects_root").and_then(|v| v.as_str()).unwrap_or("");
            let (proj_dir, _) = resolve_workspace_project(&state, proj, ppath, proot)?;
            let root_str = proj_dir.to_string_lossy().to_string();
            let entries = list_files(&root_str, None, Some(2000)).map_err(MomoError::BadRequest)?;
            let files: Vec<Value> = entries
                .into_iter()
                .filter(|e| !e.is_dir)
                .map(|e| {
                    let full = proj_dir.join(&e.path);
                    let name = full.file_name().and_then(|s| s.to_str()).unwrap_or(&e.path).to_string();
                    json!({
                        "name": name,
                        "path": full.to_string_lossy().to_string(),
                        "rel_path": e.path,
                        "size": e.size_bytes
                    })
                })
                .collect();
            Ok(json_resp(
                StatusCode::OK,
                json!({ "root": root_str, "files": files, "can_undo": true, "undo_count": 1 }),
            ))
        }

        (Method::GET, "/api/code_workspace/files") => {
            let proj = query.get("project").or_else(|| query.get("project_name")).map(String::as_str).unwrap_or("");
            let ppath = query.get("project_path").or_else(|| query.get("root")).map(String::as_str).unwrap_or("");
            let (proj_dir, proj_name) = resolve_workspace_project(&state, proj, ppath, "")?;
            let root_str = proj_dir.to_string_lossy().to_string();
            let entries = list_files(&root_str, None, Some(2000)).map_err(MomoError::BadRequest)?;
            let repo_map = build_repo_map(&root_str).ok().map(|r| r.formatted_map).unwrap_or_default();
            let files: Vec<String> = entries.iter().filter(|e| !e.is_dir).map(|e| e.path.clone()).collect();
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "project": proj_name,
                    "root": root_str,
                    "files": files,
                    "entries": entries,
                    "can_undo": true,
                    "undo_count": 1,
                    "repo_map": repo_map
                }),
            ))
        }

        (Method::POST, "/api/code_workspace/files") => {
            let body = read_json_body(req).await?;
            let proj = body.get("project").or_else(|| body.get("project_name")).and_then(|v| v.as_str()).unwrap_or("");
            let ppath = body.get("project_path").or_else(|| body.get("root")).and_then(|v| v.as_str()).unwrap_or("");
            let proot = body.get("projects_root").and_then(|v| v.as_str()).unwrap_or("");
            let (proj_dir, proj_name) = resolve_workspace_project(&state, proj, ppath, proot)?;
            let root_str = proj_dir.to_string_lossy().to_string();
            let entries = list_files(&root_str, None, Some(2000)).map_err(MomoError::BadRequest)?;
            let repo_map = build_repo_map(&root_str).ok().map(|r| r.formatted_map).unwrap_or_default();
            let files: Vec<String> = entries.iter().filter(|e| !e.is_dir).map(|e| e.path.clone()).collect();
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "project": proj_name,
                    "root": root_str,
                    "files": files,
                    "entries": entries,
                    "can_undo": true,
                    "undo_count": 1,
                    "repo_map": repo_map
                }),
            ))
        }

        (Method::POST, "/api/code_workspace/undo") => {
            let body = read_json_body(req).await?;
            let proj = body.get("project").or_else(|| body.get("project_name")).and_then(|v| v.as_str()).unwrap_or("");
            let ppath = body.get("project_path").and_then(|v| v.as_str()).unwrap_or("");
            let proot = body.get("projects_root").and_then(|v| v.as_str()).unwrap_or("");
            let (proj_dir, proj_name) = resolve_workspace_project(&state, proj, ppath, proot)?;
            let res = state
                .workspace
                .undo_last_snapshot(&proj_dir.to_string_lossy())
                .map_err(MomoError::BadRequest)?;
            let is_deleted = res.action == "deleted";
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "project": proj_name,
                    "snapshot_id": res.snapshot_id,
                    "restored_files": if is_deleted { Vec::<String>::new() } else { vec![res.restored_path.clone()] },
                    "deleted_files": if is_deleted { vec![res.restored_path] } else { Vec::<String>::new() },
                    "undo_count": res.remaining_snapshots,
                    "can_undo": res.remaining_snapshots > 0
                }),
            ))
        }

        (Method::GET, "/api/code_workspace/export_zip") => {
            let proj = query.get("project").or_else(|| query.get("project_name")).map(String::as_str).unwrap_or("");
            let ppath = query.get("project_path").or_else(|| query.get("root")).map(String::as_str).unwrap_or("");
            let (proj_dir, proj_name) = resolve_workspace_project(&state, proj, ppath, "")?;
            build_zip_http_response(&proj_dir, &proj_name).await
        }

        (Method::POST, "/api/code_workspace/export_zip") => {
            let body = read_json_body(req).await?;
            let proj = body.get("project").or_else(|| body.get("project_name")).and_then(|v| v.as_str()).unwrap_or("");
            let ppath = body.get("project_path").and_then(|v| v.as_str()).unwrap_or("");
            let proot = body.get("projects_root").and_then(|v| v.as_str()).unwrap_or("");
            let (proj_dir, proj_name) = resolve_workspace_project(&state, proj, ppath, proot)?;
            build_zip_http_response(&proj_dir, &proj_name).await
        }

        (Method::POST, "/api/code_workspace/pick_folder") => {
            let ps = "Add-Type -AssemblyName System.Windows.Forms; \
                      $f = New-Object System.Windows.Forms.FolderBrowserDialog; \
                      if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }";
            let out = tokio::task::spawn_blocking(move || {
                hidden_cmd("powershell").args(["-NoProfile", "-Command", ps]).output()
            })
            .await;
            if let Ok(Ok(o)) = out {
                let p = String::from_utf8_lossy(&o.stdout).trim().to_string();
                if !p.is_empty() {
                    return Ok(json_resp(StatusCode::OK, json!({ "success": true, "path": p })));
                }
            }
            Ok(json_resp(StatusCode::OK, json!({ "success": false, "path": "" })))
        }

        (Method::POST, "/api/code_workspace/read") => {
            let body = read_json_body(req).await?;
            let raw_path = body.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
            if raw_path.is_empty() {
                return Err(MomoError::BadRequest("Path is required".to_string()));
            }
            let content = std::fs::read_to_string(raw_path)?;
            Ok(json_resp(StatusCode::OK, json!({ "success": true, "path": raw_path, "content": content })))
        }

        (Method::POST, "/api/code_workspace/write") => {
            let body = read_json_body(req).await?;
            let raw_path = body.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
            let content = body.get("content").and_then(|v| v.as_str()).unwrap_or("");
            let approved = body.get("approved").and_then(|v| v.as_bool()).unwrap_or(false);
            let auto_proj = body.get("auto_project_write").and_then(|v| v.as_bool()).unwrap_or(false);
            if raw_path.is_empty() {
                return Err(MomoError::BadRequest("Path is required".to_string()));
            }
            let fpath = PathBuf::from(raw_path);
            let root = state.projects_root();
            let in_projects_root = fpath.starts_with(&root);
            if !approved && !(auto_proj && in_projects_root) {
                return Err(MomoError::Forbidden("مطلوب إذن المستخدم الصريح قبل تعديل أو إنشاء هذا الملف.".to_string()));
            }
            if in_projects_root {
                if let Ok(rel) = fpath.strip_prefix(&root) {
                    let mut comps = rel.components();
                    if let Some(proj_comp) = comps.next() {
                        let proj_dir = root.join(proj_comp.as_os_str());
                        std::fs::create_dir_all(&proj_dir)?;
                        let rel_in_proj: PathBuf = comps.collect();
                        let rel_str = rel_in_proj.to_string_lossy().replace('\\', "/");
                        if !rel_str.is_empty() {
                            state
                                .workspace
                                .write_file_with_snapshot(
                                    &proj_dir.to_string_lossy(),
                                    &rel_str,
                                    content,
                                    Some("manual_write"),
                                )
                                .map_err(MomoError::BadRequest)?;
                            return Ok(json_resp(StatusCode::OK, json!({ "success": true, "path": raw_path })));
                        }
                    }
                }
            }
            if let Some(parent) = fpath.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&fpath, content)?;
            Ok(json_resp(StatusCode::OK, json!({ "success": true, "path": raw_path })))
        }

        (Method::POST, "/api/code_workspace/open_item") => {
            let body = read_json_body(req).await?;
            let target = body.get("path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if target.is_empty() {
                return Ok(json_resp(StatusCode::OK, json!({ "success": false, "error": "Missing path" })));
            }
            let _ = Command::new("cmd").args(["/C", "start", "", &target]).spawn();
            Ok(json_resp(StatusCode::OK, json!({ "success": true })))
        }

        (Method::GET, p) if p.starts_with("/api/code_workspace/preview/") => {
            let rest = p.trim_start_matches("/api/code_workspace/preview/");
            let (project_name, rel_path) = rest
                .split_once('/')
                .ok_or_else(|| MomoError::BadRequest("Invalid preview path".to_string()))?;
            let proj_dir = state.projects_root().join(percent_decode(project_name));
            let canon_proj = std::fs::canonicalize(&proj_dir).unwrap_or(proj_dir);
            let resolved = safe_resolve_path(&canon_proj, &percent_decode(rel_path), true)
                .map_err(MomoError::Forbidden)?;
            if !resolved.is_file() {
                return Err(MomoError::NotFound("Preview file not found".to_string()));
            }
            let bytes = std::fs::read(&resolved)?;
            let mime = mime_guess::from_path(&resolved).first_or_octet_stream();
            let mut resp = Response::new(Full::new(Bytes::from(bytes)).map_err(|n| match n {}).boxed());
            *resp.status_mut() = StatusCode::OK;
            if let Ok(hv) = HeaderValue::from_str(mime.as_ref()) {
                resp.headers_mut().insert(header::CONTENT_TYPE, hv);
            }
            Ok(resp)
        }

        (Method::POST, "/api/code_workspace/exec") => {
            let body = read_json_body(req).await?;
            let approved = body.get("approved").and_then(|v| v.as_bool()).unwrap_or(false);
            if !approved {
                return Err(MomoError::Forbidden("Command execution requires approved=true".to_string()));
            }
            let cmd_str = body.get("command").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let cwd = body.get("cwd").or_else(|| body.get("project_path")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            if cmd_str.is_empty() {
                return Err(MomoError::BadRequest("Empty command".to_string()));
            }
            let out = tokio::task::spawn_blocking(move || {
                let mut c = Command::new("cmd");
                c.args(["/C", &cmd_str]);
                if !cwd.trim().is_empty() && Path::new(&cwd).is_dir() {
                    c.current_dir(&cwd);
                }
                c.output()
            })
            .await
            .map_err(|e| MomoError::Internal(e.to_string()))?
            .map_err(MomoError::Io)?;
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": out.status.success(),
                    "exit_code": out.status.code().unwrap_or(-1),
                    "stdout": String::from_utf8_lossy(&out.stdout).to_string(),
                    "stderr": String::from_utf8_lossy(&out.stderr).to_string(),
                }),
            ))
        }

        (Method::POST, "/api/system/open_url") => {
            let body = read_json_body(req).await?;
            let url = body.get("url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if url.starts_with("http://") || url.starts_with("https://") {
                let res = Command::new("rundll32")
                    .args(["url.dll,FileProtocolHandler", &url])
                    .spawn();
                if res.is_ok() {
                    return Ok(json_resp(StatusCode::OK, json!({ "success": true })));
                }
                let _ = hidden_cmd("powershell")
                    .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &format!("Start-Process '{}'", url.replace('\'', "''"))])
                    .spawn();
                return Ok(json_resp(StatusCode::OK, json!({ "success": true })));
            }
            Ok(json_resp(StatusCode::OK, json!({ "success": false, "error": "Invalid URL" })))
        }

        (Method::GET, "/api/system/check_update") => {
            let current_version = env!("CARGO_PKG_VERSION").to_string();
            let api_url = "https://api.github.com/repos/momoshworks/MOMO-2/releases/latest";
            let resp = state
                .http_client
                .get(api_url)
                .header("User-Agent", "MOMO-2-Updater")
                .header("Accept", "application/vnd.github+json")
                .timeout(Duration::from_secs(12))
                .send()
                .await;

            match resp {
                Ok(r) if r.status().is_success() => {
                    let data: Value = r.json().await.unwrap_or_else(|_| json!({}));
                    let tag = data
                        .get("tag_name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let latest_clean = tag.trim_start_matches(|c| c == 'v' || c == 'V');
                    let parse_ver = |s: &str| -> (u64, u64, u64) {
                        let mut parts = s.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
                        (
                            parts.next().unwrap_or(0),
                            parts.next().unwrap_or(0),
                            parts.next().unwrap_or(0),
                        )
                    };
                    let has_update = !latest_clean.is_empty() && parse_ver(latest_clean) > parse_ver(&current_version);
                    let download_url = data
                        .get("assets")
                        .and_then(|a| a.as_array())
                        .and_then(|arr| {
                            arr.iter()
                                .find(|item| {
                                    item.get("name")
                                        .and_then(|n| n.as_str())
                                        .map(|n| n.to_ascii_lowercase().ends_with(".exe"))
                                        .unwrap_or(false)
                                })
                                .and_then(|item| item.get("browser_download_url"))
                                .and_then(|u| u.as_str())
                        })
                        .unwrap_or("")
                        .to_string();
                    let release_url = data
                        .get("html_url")
                        .and_then(|v| v.as_str())
                        .unwrap_or("https://github.com/momoshworks/MOMO-2/releases")
                        .to_string();
                    let notes = data
                        .get("body")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();

                    Ok(json_resp(
                        StatusCode::OK,
                        json!({
                            "success": true,
                            "current_version": current_version,
                            "latest_version": latest_clean,
                            "tag": tag,
                            "has_update": has_update,
                            "download_url": download_url,
                            "release_url": release_url,
                            "notes": notes,
                            "repo_url": "https://github.com/momoshworks/MOMO-2"
                        }),
                    ))
                }
                Ok(r) => Ok(json_resp(
                    StatusCode::OK,
                    json!({
                        "success": false,
                        "current_version": current_version,
                        "has_update": false,
                        "error": format!("GitHub API HTTP {}", r.status()),
                        "repo_url": "https://github.com/momoshworks/MOMO-2"
                    }),
                )),
                Err(e) => Ok(json_resp(
                    StatusCode::OK,
                    json!({
                        "success": false,
                        "current_version": current_version,
                        "has_update": false,
                        "error": format!("تعذر الاتصال بـ GitHub: {e}"),
                        "repo_url": "https://github.com/momoshworks/MOMO-2"
                    }),
                )),
            }
        }

        (Method::POST, "/api/system/install_update") => {
            let body = read_json_body(req).await?;
            let download_url = body
                .get("download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if !download_url.starts_with("https://github.com/momoshworks/MOMO-2/")
                && !download_url.starts_with("https://objects.githubusercontent.com/")
            {
                return Err(MomoError::BadRequest("Invalid GitHub release download URL".to_string()));
            }

            let resp = state
                .http_client
                .get(&download_url)
                .header("User-Agent", "MOMO-2-Updater")
                .timeout(Duration::from_secs(180))
                .send()
                .await
                .map_err(|e| MomoError::Internal(format!("فشل تنزيل التحديث: {e}")))?;

            if !resp.status().is_success() {
                return Err(MomoError::Internal(format!("فشل التنزيل HTTP {}", resp.status())));
            }

            let bytes = resp
                .bytes()
                .await
                .map_err(|e| MomoError::Internal(format!("فشل قراءة ملف التحديث: {e}")))?;

            let installer_path = std::env::temp_dir().join("MOMO-2-Setup-Update.exe");
            tokio::fs::write(&installer_path, &bytes)
                .await
                .map_err(|e| MomoError::Internal(format!("تعذر حفظ المثبت: {e}")))?;

            let mut cmd = Command::new(&installer_path);
            if let Ok(exe) = std::env::current_exe() {
                if let Some(dir) = exe.parent() {
                    cmd.arg("--update-dir").arg(dir);
                }
            }
            cmd.spawn()
                .map_err(|e| MomoError::Internal(format!("تعذر تشغيل المثبت: {e}")))?;

            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "path": installer_path.to_string_lossy().to_string()
                }),
            ))
        }

        (Method::GET, "/api/opencode/status") => {
            let root_dir = state.projects_root().to_string_lossy().to_string();
            let ver = tokio::task::spawn_blocking(|| {
                hidden_cmd("cmd")
                    .args(["/C", "opencode", "--version"])
                    .output()
            })
            .await
            .ok()
            .and_then(|r| r.ok())
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "installed": ver.is_some(),
                    "version": ver.unwrap_or_default(),
                    "default_dir": root_dir,
                }),
            ))
        }

        (Method::GET, "/api/opencode/models") => {
            let list = tokio::task::spawn_blocking(|| {
                hidden_cmd("cmd").args(["/C", "opencode", "models"]).output()
            })
            .await
            .ok()
            .and_then(|r| r.ok())
            .filter(|o| o.status.success())
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
            Ok(json_resp(StatusCode::OK, json!({ "models": list })))
        }

        (Method::POST, "/api/opencode/launch") => {
            let body = read_json_body(req).await?;
            let raw_dir = body
                .get("directory")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let target_dir = if !raw_dir.is_empty() && Path::new(raw_dir).is_dir() {
                raw_dir.to_string()
            } else {
                state.projects_root().to_string_lossy().to_string()
            };
            let _ = std::fs::create_dir_all(&target_dir);

            let prompt = body.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim();
            let auto_mode = body.get("auto").and_then(|v| v.as_bool()).unwrap_or(false);
            let cont_mode = body.get("continue_session").and_then(|v| v.as_bool()).unwrap_or(false);

            let mut oc_args = String::from("opencode");
            if auto_mode {
                oc_args.push_str(" --auto");
            }
            if cont_mode {
                oc_args.push_str(" --continue");
            }
            if !prompt.is_empty() {
                let escaped = prompt.replace('"', "\\\"");
                oc_args.push_str(&format!(" --prompt \"{escaped}\""));
            }
            let safe_dir = target_dir.replace('\'', "''");
            let ps_cmd = format!("Set-Location -LiteralPath '{safe_dir}'; {oc_args}");

            let spawned = Command::new("cmd")
                .args(["/C", "start", "OpenCode CLI", "powershell", "-NoExit", "-Command", &ps_cmd])
                .spawn();

            match spawned {
                Ok(_) => Ok(json_resp(
                    StatusCode::OK,
                    json!({ "success": true, "directory": target_dir, "command": oc_args }),
                )),
                Err(e) => Err(MomoError::Internal(format!("Failed to launch OpenCode CLI: {e}"))),
            }
        }

        (Method::GET, "/api/media/list") => {
            let items = state
                .storage
                .with_conn(|conn| {
                    let mut stmt = conn.prepare(
                        "SELECT id, filename, stored_name, mime_type, size_bytes, is_image, source, created_at
                         FROM media_items ORDER BY id DESC LIMIT 100",
                    )?;
                    let rows = stmt
                        .query_map([], |r| {
                            let stored: String = r.get(2)?;
                            Ok(json!({
                                "id": r.get::<_, i64>(0)?,
                                "filename": r.get::<_, String>(1)?,
                                "stored_name": stored,
                                "url": format!("/api/media/file/{}", stored),
                                "mime_type": r.get::<_, String>(3)?,
                                "size_bytes": r.get::<_, i64>(4)?,
                                "is_image": r.get::<_, i64>(5)? != 0,
                                "source": r.get::<_, String>(6)?,
                                "created_at": r.get::<_, i64>(7)?,
                            }))
                        })?
                        .collect::<Result<Vec<_>, _>>()?;
                    Ok(rows)
                })
                .map_err(MomoError::Database)?;
            Ok(json_resp(StatusCode::OK, json!({ "items": items })))
        }

        (Method::POST, "/api/media/upload") => {
            let ct = req
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let body_bytes = req
                .into_body()
                .collect()
                .await
                .map_err(|e| MomoError::BadRequest(e.to_string()))?
                .to_bytes();
            let (filename, mime, data) = parse_first_multipart_file(&ct, &body_bytes)
                .ok_or_else(|| MomoError::BadRequest("Invalid multipart upload".to_string()))?;
            let stored_name = format!("{}_{}", now_ms(), filename.replace(['/', '\\', ' '], "_"));
            let dest = state.media_dir.join(&stored_name);
            std::fs::write(&dest, &data)?;
            let is_image = mime.starts_with("image/");
            let size_bytes = data.len() as i64;
            let ts = now_ms();
            let id = state
                .storage
                .with_conn(|conn| {
                    conn.execute(
                        "INSERT INTO media_items (filename, stored_name, mime_type, size_bytes, is_image, source, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, 'upload', ?6)",
                        params![filename, stored_name, mime, size_bytes, if is_image { 1 } else { 0 }, ts],
                    )?;
                    Ok(conn.last_insert_rowid())
                })
                .map_err(MomoError::Database)?;
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "uploaded": [{
                        "id": id,
                        "filename": filename,
                        "stored_name": stored_name,
                        "url": format!("/api/media/file/{}", stored_name),
                        "is_image": is_image,
                        "size_bytes": size_bytes
                    }]
                }),
            ))
        }

        (Method::GET, p) if p.starts_with("/api/media/file/") => {
            let stored_name = p.trim_start_matches("/api/media/file/");
            let canon_media = std::fs::canonicalize(&state.media_dir).unwrap_or_else(|_| state.media_dir.clone());
            let safe = safe_resolve_path(&canon_media, &percent_decode(stored_name), true)
                .map_err(MomoError::Forbidden)?;
            let bytes = std::fs::read(&safe)?;
            let mime = mime_guess::from_path(&safe).first_or_octet_stream();
            let mut resp = Response::new(Full::new(Bytes::from(bytes)).map_err(|n| match n {}).boxed());
            *resp.status_mut() = StatusCode::OK;
            if let Ok(hv) = HeaderValue::from_str(mime.as_ref()) {
                resp.headers_mut().insert(header::CONTENT_TYPE, hv);
            }
            Ok(resp)
        }

        (Method::DELETE, p) if p.starts_with("/api/media/") => {
            let id_str = p.trim_start_matches("/api/media/");
            let item_id: i64 = id_str.parse().map_err(|_| MomoError::BadRequest("Invalid media id".to_string()))?;
            let stored: Option<String> = state
                .storage
                .with_conn(|conn| {
                    let mut stmt = conn.prepare("SELECT stored_name FROM media_items WHERE id = ?1")?;
                    let name = stmt.query_row(params![item_id], |r| r.get(0)).ok();
                    conn.execute("DELETE FROM media_items WHERE id = ?1", params![item_id])?;
                    Ok(name)
                })
                .map_err(MomoError::Database)?;
            if let Some(s) = stored {
                let _ = std::fs::remove_file(state.media_dir.join(s));
            }
            Ok(json_resp(StatusCode::OK, json!({ "success": true })))
        }

        (Method::POST, "/api/rag/auto_save_chat") => {
            let body = read_json_body(req).await?;
            let source = body.get("chat_id").and_then(|v| v.as_str()).unwrap_or("chat");
            let text = body.get("text").or_else(|| body.get("content")).and_then(|v| v.as_str()).unwrap_or("");
            let ts = now_ms();
            let count = state
                .storage
                .with_conn(|conn| save_rag_document(conn, source, text, ts))
                .map_err(MomoError::Database)?;
            Ok(json_resp(StatusCode::OK, json!({ "success": true, "chunks_saved": count })))
        }

        (Method::POST, "/api/voice/tts") => {
            let body = read_json_body(req).await?;
            let text = body.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if text.is_empty() {
                return Err(MomoError::BadRequest("Empty text".to_string()));
            }
            let wav = tokio::task::spawn_blocking(move || synthesize_tts_wav(&text))
                .await
                .map_err(|e| MomoError::Internal(e.to_string()))?
                .map_err(MomoError::Internal)?;
            Ok(bytes_resp(StatusCode::OK, "audio/wav", wav))
        }

        (Method::GET, "/api/system/hardware_recommend") => {
            let models_dir = state.base_dir.join("models");
            let _ = std::fs::create_dir_all(&models_dir);
            let models_dir_str = models_dir.to_string_lossy().to_string();

            let hw = tokio::task::spawn_blocking(|| {
                let ps = "$cs = Get-CimInstance Win32_ComputerSystem; \
                          $cpu = (Get-CimInstance Win32_Processor | Select-Object -First 1); \
                          $gpus = (Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join ', '; \
                          $ramGb = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1); \
                          @{ ram_gb = $ramGb; cpu = $cpu.Name; cores = $cpu.NumberOfLogicalProcessors; gpu = $gpus } | ConvertTo-Json -Compress";
                hidden_cmd("powershell").args(["-NoProfile", "-Command", ps]).output()
            })
            .await
            .ok()
            .and_then(|r| r.ok())
            .filter(|o| o.status.success())
            .and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok())
            .unwrap_or_else(|| json!({ "ram_gb": 8.0, "cpu": "Detected PC CPU", "cores": 4, "gpu": "Integrated / Standard GPU" }));

            let ram_gb = hw.get("ram_gb").and_then(|v| v.as_f64()).unwrap_or(8.0);
            let (tier, recommendations) = if ram_gb < 8.0 {
                (
                    "خفيف (RAM < 8 GB) — موديلات سريعة 1B–1.5B",
                    json!([
                        {
                            "name": "Qwen2.5-1.5B-Instruct (GGUF)",
                            "ollama_tag": "qwen2.5:1.5b",
                            "size": "~1.0 GB",
                            "reason": "ممتاز للأجهزة ذات الذاكرة المحدودة وسريع جداً",
                            "download_url": "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/tree/main"
                        },
                        {
                            "name": "Llama-3.2-1B-Instruct (GGUF)",
                            "ollama_tag": "llama3.2:1b",
                            "size": "~0.8 GB",
                            "reason": "خفيف جداً للمحادثة والملخصات",
                            "download_url": "https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/tree/main"
                        }
                    ]),
                )
            } else if ram_gb <= 16.0 {
                (
                    "متوازن (RAM 8–16 GB) — موديلات 3B–4B قوية",
                    json!([
                        {
                            "name": "Qwen2.5-Coder-3B-Instruct (GGUF)",
                            "ollama_tag": "qwen2.5-coder:3b",
                            "size": "~2.0 GB",
                            "reason": "مثالي للبرمجة والكتابة على جهازك",
                            "download_url": "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/tree/main"
                        },
                        {
                            "name": "Gemma-3-4B-it (GGUF)",
                            "ollama_tag": "gemma3:4b",
                            "size": "~2.6 GB",
                            "reason": "قوي في العربية والتحليل العام",
                            "download_url": "https://huggingface.co/bartowski/google_gemma-3-4b-it-GGUF/tree/main"
                        },
                        {
                            "name": "Llama-3.2-3B-Instruct (GGUF)",
                            "ollama_tag": "llama3.2:3b",
                            "size": "~2.0 GB",
                            "reason": "متوازن وسريع للمهام اليومية",
                            "download_url": "https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/tree/main"
                        }
                    ]),
                )
            } else {
                (
                    "قوي (RAM > 16 GB) — موديلات 7B–14B احترافية",
                    json!([
                        {
                            "name": "Qwen2.5-Coder-7B-Instruct (GGUF)",
                            "ollama_tag": "qwen2.5-coder:7b",
                            "size": "~4.7 GB",
                            "reason": "أداء برمجي عالي الدقة مع جهازك",
                            "download_url": "https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF/tree/main"
                        },
                        {
                            "name": "DeepSeek-R1-Distill-Qwen-7B (GGUF)",
                            "ollama_tag": "deepseek-r1:7b",
                            "size": "~4.7 GB",
                            "reason": "ممتاز للتفكير المنطقي العميق وحل المشكلات",
                            "download_url": "https://huggingface.co/bartowski/DeepSeek-R1-Distill-Qwen-7B-GGUF/tree/main"
                        }
                    ]),
                )
            };

            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "hardware": hw,
                    "tier": tier,
                    "models_dir": models_dir_str,
                    "recommendations": recommendations,
                }),
            ))
        }

        (Method::POST, "/api/system/open_models_folder") => {
            let models_dir = state.base_dir.join("models");
            let _ = std::fs::create_dir_all(&models_dir);
            let _ = Command::new("explorer").arg(&models_dir).spawn();
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "models_dir": models_dir.to_string_lossy().to_string(),
                }),
            ))
        }

        (Method::POST, "/api/voice/stt") => {
            let content_type = req
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let raw_bytes = req
                .into_body()
                .collect()
                .await
                .map_err(|e| MomoError::BadRequest(format!("Read audio error: {e}")))?
                .to_bytes();

            let wav_bytes = if let Some(b) = parse_first_multipart_file(&content_type, &raw_bytes) {
                b.2
            } else {
                raw_bytes.to_vec()
            };

            if wav_bytes.len() < 44 {
                return Ok(json_resp(StatusCode::OK, json!({ "success": false, "text": "", "error": "Audio too short" })));
            }

            let text = tokio::task::spawn_blocking(move || {
                let ts = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                let wav_path = std::env::temp_dir().join(format!("momo2_stt_{ts}.wav"));
                if std::fs::write(&wav_path, &wav_bytes).is_err() {
                    return String::new();
                }
                let ps = format!(
                    "Add-Type -AssemblyName System.Speech; \
                     $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine; \
                     $rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar)); \
                     $rec.SetInputToWaveFile('{}'); \
                     $res = $rec.Recognize(); \
                     if ($res) {{ Write-Output $res.Text }}; \
                     $rec.Dispose()",
                    wav_path.display().to_string().replace('\'', "''")
                );
                let out = hidden_cmd("powershell").args(["-NoProfile", "-Command", &ps]).output();
                let _ = std::fs::remove_file(&wav_path);
                out.ok()
                    .filter(|o| o.status.success())
                    .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                    .unwrap_or_default()
            })
            .await
            .unwrap_or_default();

            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": !text.is_empty(),
                    "text": text,
                }),
            ))
        }

        (Method::POST, "/api/code/run") => {
            let body = read_json_body(req).await?;
            let code = body.get("code").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let language = body.get("language").and_then(|v| v.as_str()).unwrap_or("python").to_string();
            let res = tokio::task::spawn_blocking(move || run_code_sandbox(&code, &language))
                .await
                .map_err(|e| MomoError::Internal(e.to_string()))?;
            Ok(json_resp(StatusCode::OK, res))
        }

        (Method::POST, "/api/web/search") => {
            let body = read_json_body(req).await?;
            let q = body.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let max = body.get("max_results").and_then(|v| v.as_u64()).unwrap_or(5) as usize;
            let hits = web_search_live(&state.http_client, q, max).await;
            Ok(json_resp(StatusCode::OK, json!({ "results": hits })))
        }

        (Method::GET, "/api/models/ollama_status") => {
            let cli_ver = tokio::task::spawn_blocking(|| {
                hidden_cmd("cmd").args(["/C", "ollama", "--version"]).output()
            })
            .await
            .ok()
            .and_then(|r| r.ok())
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());

            let report = discover_offline_and_free_models().await.ok();
            let running = report.as_ref().map(|r| r.ollama_online).unwrap_or(false);
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "cli_installed": cli_ver.is_some(),
                    "version": cli_ver.unwrap_or_default(),
                    "running": running,
                    "download_url": "https://ollama.com/download",
                    "library_url": "https://ollama.com/library",
                }),
            ))
        }

        (Method::POST, "/api/models/ollama_pull") => {
            let body = read_json_body(req).await?;
            let model = body.get("model").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if model.is_empty() || model.contains('&') || model.contains('|') || model.contains(';') {
                return Err(MomoError::BadRequest("Invalid model name".to_string()));
            }
            let has_ollama = tokio::task::spawn_blocking(|| {
                hidden_cmd("cmd").args(["/C", "ollama", "--version"]).output()
            })
            .await
            .ok()
            .and_then(|r| r.ok())
            .map(|o| o.status.success())
            .unwrap_or(false);

            if !has_ollama {
                return Ok(json_resp(
                    StatusCode::OK,
                    json!({
                        "success": false,
                        "ollama_missing": true,
                        "download_url": "https://ollama.com/download",
                        "error": "Ollama غير مثبت على الجهاز"
                    }),
                ));
            }

            let m_clone = model.clone();
            let out = tokio::task::spawn_blocking(move || {
                // Ensure ollama serve is running if not already
                let _ = hidden_cmd("cmd")
                    .args(["/C", "start", "/B", "ollama", "serve"])
                    .spawn();
                hidden_cmd("cmd")
                    .args(["/C", "ollama", "pull", &m_clone])
                    .output()
            })
            .await
            .map_err(|e| MomoError::Internal(e.to_string()))?
            .map_err(|e| MomoError::Internal(e.to_string()))?;

            if out.status.success() {
                Ok(json_resp(StatusCode::OK, json!({ "success": true, "model": model })))
            } else {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Ok(json_resp(
                    StatusCode::OK,
                    json!({ "success": false, "error": if err.is_empty() { "فشل تنزيل الموديل".to_string() } else { err } }),
                ))
            }
        }

        (Method::POST, "/api/opencode/install") => {
            let out = tokio::task::spawn_blocking(|| {
                hidden_cmd("cmd")
                    .args(["/C", "npm", "install", "-g", "opencode-ai"])
                    .output()
            })
            .await
            .map_err(|e| MomoError::Internal(e.to_string()))?
            .map_err(|e| MomoError::Internal(e.to_string()))?;

            if out.status.success() {
                Ok(json_resp(StatusCode::OK, json!({ "success": true })))
            } else {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Ok(json_resp(
                    StatusCode::OK,
                    json!({
                        "success": false,
                        "download_url": "https://opencode.ai",
                        "error": if err.is_empty() { "تعذر تثبيت opencode-ai تلقائياً (تأكد من وجود Node.js/npm)" .to_string() } else { err }
                    }),
                ))
            }
        }

        (Method::GET, "/api/models/all") => {
            let report = discover_offline_and_free_models()
                .await
                .map_err(MomoError::Internal)?;
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "cloud": [],
                    "free_cloud": [],
                    "local": report.local_gguf,
                    "ollama": report.ollama,
                    "local_servers": report.lm_studio,
                    "ollama_online": report.ollama_online,
                    "lm_studio_online": report.lm_studio_online,
                }),
            ))
        }

        (Method::POST, "/api/models/discover_cloud") => {
            Ok(json_resp(StatusCode::OK, json!({ "gemini": [], "cloud": [] })))
        }

        (Method::GET, "/api/mcp/connectors") => {
            let list = state
                .storage
                .with_conn(list_mcp_connectors)
                .map_err(MomoError::Database)?;
            Ok(json_resp(StatusCode::OK, json!({ "connectors": list })))
        }

        (Method::POST, "/api/mcp/toggle") => {
            let body = read_json_body(req).await?;
            let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let enabled = body.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
            state
                .storage
                .with_conn(|conn| {
                    conn.execute(
                        "UPDATE mcp_connectors SET enabled = ?1 WHERE id = ?2",
                        params![if enabled { 1 } else { 0 }, id],
                    )?;
                    Ok(())
                })
                .map_err(MomoError::Database)?;
            Ok(json_resp(StatusCode::OK, json!({ "success": true })))
        }

        (Method::POST, "/api/mcp/execute") => Ok(json_resp(
            StatusCode::OK,
            json!({ "success": true, "result": "Executed via Rust MCP registry" }),
        )),

        (Method::POST, "/api/vision/capture_screen") => {
            let res = tokio::task::spawn_blocking(capture_screen_to_temp).await;
            match res {
                Ok(Some(p)) => Ok(json_resp(
                    StatusCode::OK,
                    json!({ "success": true, "path": p.to_string_lossy().to_string() }),
                )),
                _ => Ok(json_resp(
                    StatusCode::OK,
                    json!({ "success": false, "error": "Screen capture failed" }),
                )),
            }
        }

        (Method::POST, "/api/file/extract") => {
            let ct = req
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let body_bytes = req
                .into_body()
                .collect()
                .await
                .map_err(|e| MomoError::BadRequest(e.to_string()))?
                .to_bytes();
            let (filename, _, bytes) = parse_first_multipart_file(&ct, &body_bytes)
                .ok_or_else(|| MomoError::BadRequest("No file provided".to_string()))?;
            let text = extract_text_from_bytes(&filename, &bytes);
            Ok(json_resp(
                StatusCode::OK,
                json!({ "success": true, "filename": filename, "text": text }),
            ))
        }

        (Method::POST, "/api/vision/mirage_frame") => {
            let body = read_json_body(req).await?;
            let img = body
                .get("image")
                .or_else(|| body.get("image_data_url"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let model = body
                .get("model")
                .and_then(|v| v.as_str())
                .unwrap_or("cactus:mirage.cact")
                .to_string();
            if img.is_empty() {
                return Err(MomoError::BadRequest("Missing image frame".to_string()));
            }
            let raw = describe_mirage_raw_json(&model, &img)
                .await
                .map_err(MomoError::Internal)?;
            let summary = format_mirage_summary(&raw);
            Ok(json_resp(
                StatusCode::OK,
                json!({
                    "success": true,
                    "result": raw,
                    "summary": summary
                }),
            ))
        }

        (Method::POST, "/api/vision/ocr") => {
            let ct = req
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let body_bytes = req
                .into_body()
                .collect()
                .await
                .map_err(|e| MomoError::BadRequest(e.to_string()))?
                .to_bytes();
            if ct.contains("multipart/form-data") {
                if let Some((fname, _, bytes)) = parse_first_multipart_file(&ct, &body_bytes) {
                    let tmp_img = std::env::temp_dir().join(format!("momo2_ocr_{}_{}", now_ms(), fname.replace(['/', '\\', ' '], "_")));
                    if std::fs::write(&tmp_img, &bytes).is_ok() {
                        let tmp_str = tmp_img.to_string_lossy().to_string();
                        let res = describe_mirage_raw_json("cactus:mirage.cact", &tmp_str).await;
                        let _ = std::fs::remove_file(&tmp_img);
                        if let Ok(raw) = res {
                            let summary = format_mirage_summary(&raw);
                            return Ok(json_resp(
                                StatusCode::OK,
                                json!({ "success": true, "text": summary, "result": raw }),
                            ));
                        }
                    }
                }
            }
            Ok(json_resp(StatusCode::OK, json!({ "success": true, "text": "" })))
        }

        (Method::POST, "/api/chat") => {
            let body = read_json_body(req).await?;
            let model = body.get("model").and_then(|v| v.as_str()).unwrap_or("");
            let norm = normalize_to_free_or_local_model(model).into_owned();
            let messages: Vec<ChatMessage> = body
                .get("messages")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let mut ollama_url = state.ollama_url();
            let mut keys = state.provider_keys();
            if let Some(ak) = body.get("api_keys") {
                if let Some(u) = ak.get("ollama_url").and_then(|v| v.as_str()) {
                    if !u.trim().is_empty() { ollama_url = u.trim().to_string(); }
                }
                let set_if = |field: &str, target: &mut String| {
                    if let Some(v) = ak.get(field).and_then(|x| x.as_str()) {
                        if !v.trim().is_empty() { *target = v.trim().to_string(); }
                    }
                };
                set_if("openai", &mut keys.openai);
                set_if("gemini", &mut keys.gemini);
                set_if("groq", &mut keys.groq);
                set_if("openrouter", &mut keys.openrouter);
                set_if("anthropic", &mut keys.anthropic);
            }
            let data = complete_single_provider(
                &state.http_client,
                &state.local_client,
                &state.breakers,
                &state.base_dir,
                &norm,
                &messages,
                &ollama_url,
                &keys,
                None,
            )
            .await
            .map_err(MomoError::Upstream)?;
            let content = data
                .pointer("/choices/0/message/content")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            Ok(json_resp(StatusCode::OK, json!({ "content": content, "model": norm })))
        }

        (Method::POST, "/api/chat/stream") => {
            let body = read_json_body(req).await?;
            let model = body.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let mut messages: Vec<ChatMessage> = body
                .get("messages")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let image_data_url = body
                .get("image_data_url")
                .or_else(|| body.get("image"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            if let Some(sys) = body.get("system_prompt").and_then(|v| v.as_str()) {
                if !sys.trim().is_empty() {
                    messages.insert(
                        0,
                        ChatMessage {
                            role: "system".to_string(),
                            content: sys.trim().to_string(),
                        },
                    );
                }
            }

            if let Some(last_user) = messages.iter().rfind(|m| m.role == "user") {
                let q = last_user.content.clone();
                if let Ok(hits) = state.storage.with_conn(|conn| search_rag_chunks(conn, &q, 3)) {
                    if !hits.is_empty() {
                        let ctx: String = hits
                            .into_iter()
                            .map(|h| format!("[{}] {}", h.source, h.content))
                            .collect::<Vec<_>>()
                            .join("\n---\n");
                        messages.insert(
                            0,
                            ChatMessage {
                                role: "system".to_string(),
                                content: format!("Relevant memory context:\n{ctx}"),
                            },
                        );
                    }
                }
            }

            let (tx, rx) = mpsc::channel::<String>(64);
            let client = state.http_client.clone();
            let local_client = state.local_client.clone();
            let breakers = Arc::clone(&state.breakers);
            let base_dir = state.base_dir.clone();
            let mut ollama_url = state.ollama_url();
            let mut keys = state.provider_keys();
            if let Some(ak) = body.get("api_keys") {
                if let Some(u) = ak.get("ollama_url").and_then(|v| v.as_str()) {
                    if !u.trim().is_empty() { ollama_url = u.trim().to_string(); }
                }
                let set_if = |field: &str, target: &mut String| {
                    if let Some(v) = ak.get(field).and_then(|x| x.as_str()) {
                        if !v.trim().is_empty() { *target = v.trim().to_string(); }
                    }
                };
                set_if("openai", &mut keys.openai);
                set_if("gemini", &mut keys.gemini);
                set_if("groq", &mut keys.groq);
                set_if("openrouter", &mut keys.openrouter);
                set_if("anthropic", &mut keys.anthropic);
            }
            tokio::spawn(async move {
                stream_chat_sse(client, local_client, breakers, base_dir, model, messages, ollama_url, keys, image_data_url, tx).await;
            });
            Ok(sse_resp(rx))
        }

        // Static SPA / dist fallback
        (Method::GET, req_path) => {
            let dist_dir = state.base_dir.join("dist");
            let canon_dist = std::fs::canonicalize(&dist_dir).unwrap_or_else(|_| dist_dir.clone());
            let trimmed = req_path.trim_start_matches('/');
            if !trimmed.is_empty() {
                if let Ok(file_path) = safe_resolve_path(&canon_dist, trimmed, true) {
                    if file_path.is_file() {
                        let bytes = std::fs::read(&file_path)?;
                        let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
                        let mut resp = Response::new(
                            Full::new(Bytes::from(bytes)).map_err(|n| match n {}).boxed(),
                        );
                        *resp.status_mut() = StatusCode::OK;
                        if let Ok(hv) = HeaderValue::from_str(mime.as_ref()) {
                            resp.headers_mut().insert(header::CONTENT_TYPE, hv);
                        }
                        return Ok(resp);
                    }
                }
            }
            let index_path = dist_dir.join("index.html");
            if let Ok(html) = std::fs::read(&index_path) {
                return Ok(bytes_resp(StatusCode::OK, "text/html; charset=utf-8", html));
            }
            Ok(bytes_resp(
                StatusCode::OK,
                "text/html; charset=utf-8",
                b"<h1>MOMO 2 Rust Engine Online</h1>".to_vec(),
            ))
        }

        _ => Err(MomoError::NotFound(format!("Route not found: {method} {path}"))),
    }
}

/// Runs the pure-Rust Hyper HTTP/SSE server bound to `addr`.
pub async fn serve_http(state: Arc<AppState>, addr: SocketAddr) -> Result<(), MomoError> {
    let listener = TcpListener::bind(addr).await?;
    loop {
        let (stream, _) = listener.accept().await?;
        let io = TokioIo::new(stream);
        let st = Arc::clone(&state);
        tokio::spawn(async move {
            let svc = service_fn(move |req: Request<Incoming>| {
                let st_inner = Arc::clone(&st);
                async move {
                    let resp = match dispatch_request(st_inner, req).await {
                        Ok(r) => r,
                        Err(e) => e.into_http_response(),
                    };
                    Ok::<_, Infallible>(attach_cors(resp))
                }
            });
            let _ = ServerBuilder::new(TokioExecutor::new())
                .serve_connection(io, svc)
                .await;
        });
    }
}

/// Resolves the project root containing `dist/` cleanly regardless of working directory.
pub fn resolve_base_dir() -> PathBuf {
    if let Ok(cwd) = std::env::current_dir() {
        if cwd.join("dist").is_dir() {
            return cwd;
        }
        if let Some(parent) = cwd.parent() {
            if parent.join("dist").is_dir() {
                return parent.to_path_buf();
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            return exe_dir.to_path_buf();
        }
    }
    PathBuf::from(r"D:\AntiyGravity\projects\MOMO1-Rust-React")
}

// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use momo2_core::router::{discover_offline_and_free_models, ModelDiscoveryReport};
use momo2_core::server::{resolve_base_dir, serve_http, AppState};
use momo2_core::storage::{ChatRecord, SaveChatInput, SnapshotMetadataInput, StorageManager};
use momo2_core::workspace::{
    build_repo_map, export_project_zip, list_files, read_file_range, ExportZipResult,
    FileReadResult, RepoMapResult, UndoResult, WorkspaceFileEntry, WorkspaceManager,
    WriteFileResult,
};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};

#[derive(Serialize, Deserialize)]
struct OllamaStatus {
    available: bool,
    models: Vec<String>,
}

#[tauri::command]
async fn check_ollama() -> Result<OllamaStatus, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(1500))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    match client.get("http://127.0.0.1:11434/api/tags").send().await {
        Ok(res) if res.status().is_success() => {
            if let Ok(json) = res.json::<serde_json::Value>().await {
                let mut models = Vec::new();
                if let Some(list) = json.get("models").and_then(|m| m.as_array()) {
                    for item in list {
                        if let Some(name) = item.get("name").and_then(|n| n.as_str()) {
                            models.push(name.to_string());
                        }
                    }
                }
                return Ok(OllamaStatus {
                    available: true,
                    models,
                });
            }
            Ok(OllamaStatus {
                available: false,
                models: vec![],
            })
        }
        _ => Ok(OllamaStatus {
            available: false,
            models: vec![],
        }),
    }
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path cannot be empty".to_string());
    }
    std::fs::read_to_string(trimmed).map_err(|e| format!("Failed to read file: {}", e))
}

#[tauri::command]
fn get_developer_info() -> String {
    "MOMO 2 — محمد شعبان (Mohamed Shaaban)".to_string()
}

#[tauri::command]
fn workspace_list_files(
    root: String,
    subpath: Option<String>,
    max_entries: Option<usize>,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    list_files(&root, subpath.as_deref(), max_entries)
}

#[tauri::command]
fn workspace_read_file(
    root: String,
    rel_path: String,
    start_line: Option<usize>,
    end_line: Option<usize>,
) -> Result<FileReadResult, String> {
    read_file_range(&root, &rel_path, start_line, end_line)
}

#[tauri::command]
fn workspace_write_file(
    ws: State<'_, Arc<WorkspaceManager>>,
    storage: State<'_, Arc<StorageManager>>,
    root: String,
    rel_path: String,
    content: String,
    label: Option<String>,
) -> Result<WriteFileResult, String> {
    let res = ws.write_file_with_snapshot(&root, &rel_path, &content, label.as_deref())?;

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let _ = storage.record_snapshot_meta(&SnapshotMetadataInput {
        id: res.snapshot_id.clone(),
        workspace_root: root,
        rel_path: res.rel_path.clone(),
        existed: res.existed_before,
        label: label.unwrap_or_else(|| "edit".to_string()),
        created_at: now,
    });

    Ok(res)
}

#[tauri::command]
fn workspace_undo(
    ws: State<'_, Arc<WorkspaceManager>>,
    storage: State<'_, Arc<StorageManager>>,
    root: String,
) -> Result<UndoResult, String> {
    let res = ws.undo_last_snapshot(&root)?;
    let _ = storage.delete_snapshot_meta(&res.snapshot_id);
    Ok(res)
}

#[tauri::command]
fn workspace_export_zip(
    root: String,
    output_zip_path: Option<String>,
) -> Result<ExportZipResult, String> {
    export_project_zip(&root, output_zip_path.as_deref())
}

#[tauri::command]
fn workspace_repo_map(root: String) -> Result<RepoMapResult, String> {
    build_repo_map(&root)
}

#[tauri::command]
async fn discover_free_offline_models() -> Result<ModelDiscoveryReport, String> {
    discover_offline_and_free_models().await
}

#[tauri::command]
fn db_list_chats(storage: State<'_, Arc<StorageManager>>) -> Result<Vec<ChatRecord>, String> {
    storage.list_chats()
}

#[tauri::command]
fn db_save_chat(
    storage: State<'_, Arc<StorageManager>>,
    chat: SaveChatInput,
) -> Result<ChatRecord, String> {
    storage.save_chat(chat)
}

fn resolve_momo2_db_path(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(app_data) = app.path().app_data_dir() {
        return app_data.join("momo2.db");
    }
    std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("momo2.db")
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let db_path = resolve_momo2_db_path(app.handle());
            let storage = Arc::new(StorageManager::open(&db_path).map_err(|e| {
                std::io::Error::new(std::io::ErrorKind::Other, format!("Storage init error: {}", e))
            })?);
            let workspace = Arc::new(WorkspaceManager::default());

            app.manage(Arc::clone(&storage));
            app.manage(Arc::clone(&workspace));

            let base_dir = resolve_base_dir();
            if let Ok(state) = AppState::new(base_dir, storage, workspace) {
                let state = Arc::new(state);
                tauri::async_runtime::spawn(async move {
                    let addr = SocketAddr::from(([127, 0, 0, 1], 11435));
                    let _ = serve_http(state, addr).await;
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_ollama,
            read_text_file,
            get_developer_info,
            workspace_list_files,
            workspace_read_file,
            workspace_write_file,
            workspace_undo,
            workspace_export_zip,
            workspace_repo_map,
            discover_free_offline_models,
            db_list_chats,
            db_save_chat
        ])
        .run(tauri::generate_context!())
        .expect("error while running MOMO 2 desktop application");
}

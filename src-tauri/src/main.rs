// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
struct OllamaStatus {
    available: bool,
    models: Vec<String>,
}

#[tauri::command]
async fn check_ollama() -> Result<OllamaStatus, String> {
    let client = reqwest::Client::new();
    match client.get("http://localhost:11434/api/tags").send().await {
        Ok(res) => {
            if res.status().is_success() {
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
            }
            Ok(OllamaStatus {
                available: false,
                models: vec![],
            })
        }
        Err(_) => Ok(OllamaStatus {
            available: false,
            models: vec![],
        }),
    }
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Failed to read file: {}", e))
}

#[tauri::command]
fn get_developer_info() -> String {
    "محمد شعبان (Mohamed Shaaban)".to_string()
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            check_ollama,
            read_text_file,
            get_developer_info
        ])
        .run(tauri::generate_context!())
        .expect("error while running MOMO 1 desktop application");
}

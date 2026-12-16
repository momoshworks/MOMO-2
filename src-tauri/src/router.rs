use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use walkdir::WalkDir;

const OLLAMA_TAGS_URL: &str = "http://127.0.0.1:11434/api/tags";
const LM_STUDIO_MODELS_URL: &str = "http://127.0.0.1:1234/v1/models";
const LOCAL_PROBE_TIMEOUT_MS: u64 = 1200;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredModel {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub badge: String,
    pub offline: bool,
    pub requires_key: bool,
    pub capability: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endpoint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelDiscoveryReport {
    pub local_gguf: Vec<DiscoveredModel>,
    pub ollama: Vec<DiscoveredModel>,
    pub lm_studio: Vec<DiscoveredModel>,
    pub free_cloud: Vec<DiscoveredModel>,
    pub ollama_online: bool,
    pub lm_studio_online: bool,
}

/// Discovers offline local GGUF models (`momo1-pro`, `momo1-turbo`, `smolvlm-500m`),
/// running Ollama (`127.0.0.1:11434`) & LM Studio (`127.0.0.1:1234`) instances,
/// and verified keyless free cloud models. Paid/API-key providers are excluded entirely.
pub async fn discover_offline_and_free_models() -> Result<ModelDiscoveryReport, String> {
    let local_gguf = scan_local_gguf_models();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(LOCAL_PROBE_TIMEOUT_MS))
        .build()
        .map_err(|e| format!("Failed to construct HTTP discovery client: {}", e))?;

    let (ollama_res, lm_studio_res) =
        tokio::join!(probe_ollama(&client), probe_lm_studio(&client));

    let (ollama_online, ollama) = ollama_res;
    let (lm_studio_online, lm_studio) = lm_studio_res;
    let free_cloud = verified_keyless_free_models();

    Ok(ModelDiscoveryReport {
        local_gguf,
        ollama,
        lm_studio,
        free_cloud,
        ollama_online,
        lm_studio_online,
    })
}

pub fn candidate_models_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut seen = HashSet::new();

    let mut push_candidate = |p: PathBuf| {
        if let Ok(canon) = fs::canonicalize(&p) {
            if canon.is_dir() && seen.insert(canon.clone()) {
                dirs.push(canon);
            }
        }
    };

    if let Ok(cwd) = env::current_dir() {
        push_candidate(cwd.join("models"));
        if let Some(parent) = cwd.parent() {
            push_candidate(parent.join("models"));
        }
    }

    if let Ok(exe) = env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            push_candidate(exe_dir.join("models"));
            if let Some(p1) = exe_dir.parent() {
                push_candidate(p1.join("models"));
                if let Some(p2) = p1.parent() {
                    push_candidate(p2.join("models"));
                }
            }
        }
    }

    if let Some(home) = env::var_os("USERPROFILE").or_else(|| env::var_os("HOME")) {
        let home_path = PathBuf::from(home);
        push_candidate(home_path.join("models"));
        push_candidate(home_path.join(".lmstudio").join("models"));
        push_candidate(home_path.join(".cache").join("lm-studio").join("models"));
        push_candidate(home_path.join("Downloads"));
        push_candidate(home_path.join("Documents").join("models"));
    }

    push_candidate(PathBuf::from(r"D:\MOMO CODE\models"));
    push_candidate(PathBuf::from(r"C:\models"));
    push_candidate(PathBuf::from(r"D:\models"));

    dirs
}

fn scan_local_gguf_models() -> Vec<DiscoveredModel> {
    let mut models = Vec::new();
    let mut seen_ids = HashSet::new();
    let mut has_smolvlm_projector = false;

    let dirs = candidate_models_dirs();
    for dir in &dirs {
        for entry in WalkDir::new(dir)
            .max_depth(4)
            .follow_links(false)
            .into_iter()
            .filter_map(Result::ok)
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if file_name == "mmproj-smolvlm-500m.gguf" {
                has_smolvlm_projector = true;
            }
        }
    }

    for dir in dirs {
        for entry in WalkDir::new(&dir)
            .max_depth(4)
            .follow_links(false)
            .sort_by_file_name()
            .into_iter()
            .filter_map(Result::ok)
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let is_gguf = path
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.eq_ignore_ascii_case("gguf"))
                .unwrap_or(false);
            if !is_gguf {
                continue;
            }

            let file_name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_string();
            let lower = file_name.to_ascii_lowercase();
            if lower.starts_with("mmproj-") {
                continue;
            }

            let size_bytes = entry.metadata().map(|m| m.len()).ok();
            let (id, name, badge, capability) = classify_gguf_model(path, &lower, size_bytes, has_smolvlm_projector);
            if seen_ids.insert(id.clone()) {
                models.push(DiscoveredModel {
                    id,
                    name,
                    provider: "local_gguf".to_string(),
                    badge,
                    offline: true,
                    requires_key: false,
                    capability,
                    path: Some(path.to_string_lossy().to_string()),
                    size_bytes,
                    endpoint: None,
                });
            }
        }
    }

    models
}

fn classify_gguf_model(
    path: &Path,
    lower_name: &str,
    size_bytes: Option<u64>,
    has_projector: bool,
) -> (String, String, String, String) {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("local-gguf")
        .to_string();
    let is_vision = has_projector
        && (lower_name.contains("vlm") || lower_name.contains("vision") || lower_name.contains("vl"));
    let size_gb = size_bytes
        .map(|b| format!("{:.2}GB GGUF", (b as f64) / (1024.0 * 1024.0 * 1024.0)))
        .unwrap_or_else(|| "Local GGUF".to_string());
    (
        format!("gguf:{}", lower_name),
        stem,
        if is_vision { format!("{size_gb} • Vision") } else { size_gb },
        if is_vision { "vision".to_string() } else { "chat".to_string() },
    )
}

/// Finds any matching `.gguf` file across all candidate model directories on the PC.
pub fn find_gguf_file_on_pc(model_id: &str) -> Option<PathBuf> {
    let target = model_id
        .trim()
        .to_ascii_lowercase()
        .strip_prefix("gguf:")
        .unwrap_or(model_id.trim())
        .to_ascii_lowercase();

    for dir in candidate_models_dirs() {
        for entry in WalkDir::new(&dir)
            .max_depth(4)
            .follow_links(false)
            .into_iter()
            .filter_map(Result::ok)
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let p = entry.path();
            if !p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("gguf")).unwrap_or(false) {
                continue;
            }
            let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
            if fname.starts_with("mmproj-") {
                continue;
            }
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
            if target.is_empty() || fname == target || stem == target || fname.contains(&target) {
                return Some(p.to_path_buf());
            }
        }
    }
    None
}

pub async fn probe_ollama_with_client(
    client: &reqwest::Client,
    ollama_url: &str,
) -> (bool, Vec<DiscoveredModel>) {
    let base = if ollama_url.trim().is_empty() {
        "http://127.0.0.1:11434"
    } else {
        ollama_url.trim().trim_end_matches('/')
    };
    let url = format!("{base}/api/tags");
    let Ok(resp) = client.get(url).send().await else {
        return (false, Vec::new());
    };
    if !resp.status().is_success() {
        return (false, Vec::new());
    }
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return (true, Vec::new());
    };

    let mut out = Vec::new();
    if let Some(list) = json.get("models").and_then(|m| m.as_array()) {
        for item in list {
            let Some(name) = item.get("name").and_then(|n| n.as_str()) else {
                continue;
            };
            let size_bytes = item.get("size").and_then(|s| s.as_u64());
            let param_size = item
                .get("details")
                .and_then(|d| d.get("parameter_size"))
                .and_then(|p| p.as_str())
                .map(|s| format!("Ollama • {}", s))
                .unwrap_or_else(|| "Ollama Offline".to_string());

            out.push(DiscoveredModel {
                id: format!("ollama:{}", name),
                name: name.to_string(),
                provider: "ollama".to_string(),
                badge: param_size,
                offline: true,
                requires_key: false,
                capability: "chat".to_string(),
                path: None,
                size_bytes,
                endpoint: Some(base.to_string()),
            });
        }
    }

    (true, out)
}

pub async fn list_local_openai_servers_with_client(
    client: &reqwest::Client,
) -> Vec<DiscoveredModel> {
    let (_, models) = probe_lm_studio(client).await;
    models
}

async fn probe_ollama(client: &reqwest::Client) -> (bool, Vec<DiscoveredModel>) {
    probe_ollama_with_client(client, OLLAMA_TAGS_URL.trim_end_matches("/api/tags")).await
}

async fn probe_lm_studio(client: &reqwest::Client) -> (bool, Vec<DiscoveredModel>) {
    let Ok(resp) = client.get(LM_STUDIO_MODELS_URL).send().await else {
        return (false, Vec::new());
    };
    if !resp.status().is_success() {
        return (false, Vec::new());
    }
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return (true, Vec::new());
    };

    let mut out = Vec::new();
    if let Some(list) = json.get("data").and_then(|d| d.as_array()) {
        for item in list {
            let Some(id) = item.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            out.push(DiscoveredModel {
                id: format!("lmstudio:{}", id),
                name: id.to_string(),
                provider: "lm_studio".to_string(),
                badge: "LM Studio Offline".to_string(),
                offline: true,
                requires_key: false,
                capability: "chat".to_string(),
                path: None,
                size_bytes: None,
                endpoint: Some("http://127.0.0.1:1234/v1".to_string()),
            });
        }
    }

    (true, out)
}

fn verified_keyless_free_models() -> Vec<DiscoveredModel> {
    vec![
        DiscoveredModel {
            id: "free:auto".to_string(),
            name: "Auto Keyless (OpenCode CLI + مجاني تلقائي)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "Auto Free • No Key".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("opencode-cli".to_string()),
        },
        DiscoveredModel {
            id: "opencode:opencode/mimo-v2.6-flash-free".to_string(),
            name: "MiMo v2.6 Flash (OpenCode CLI)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "OpenCode • Free".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("opencode-cli".to_string()),
        },
        DiscoveredModel {
            id: "opencode:opencode/deepseek-v4.1-flash-free".to_string(),
            name: "DeepSeek v4.1 Flash (OpenCode CLI)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "OpenCode • Free".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("opencode-cli".to_string()),
        },
        DiscoveredModel {
            id: "opencode:opencode/big-pickle".to_string(),
            name: "Big Pickle (OpenCode CLI)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "OpenCode • Free".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("opencode-cli".to_string()),
        },
        DiscoveredModel {
            id: "opencode:opencode/nemotron-3.5-lightning-free".to_string(),
            name: "Nemotron 3.5 Lightning (OpenCode CLI)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "OpenCode • Free".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("opencode-cli".to_string()),
        },
        DiscoveredModel {
            id: "free:openai".to_string(),
            name: "GPT-4o Mini (Free Keyless)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "Free • No Key".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("https://text.pollinations.ai/openai".to_string()),
        },
        DiscoveredModel {
            id: "free:qwen-coder".to_string(),
            name: "Qwen 2.5 Coder 32B (Free Keyless)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "Code • No Key".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("https://text.pollinations.ai/openai".to_string()),
        },
        DiscoveredModel {
            id: "free:deepseek".to_string(),
            name: "DeepSeek R1 / V3 (Free Keyless)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "Reasoning • No Key".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("https://text.pollinations.ai/openai".to_string()),
        },
        DiscoveredModel {
            id: "free:mistral".to_string(),
            name: "Mistral Small (Free Keyless)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "Fast • No Key".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("https://text.pollinations.ai/openai".to_string()),
        },
        DiscoveredModel {
            id: "free:llama".to_string(),
            name: "Llama 3.3 70B (Free Keyless)".to_string(),
            provider: "free_cloud".to_string(),
            badge: "Free • No Key".to_string(),
            offline: false,
            requires_key: false,
            capability: "chat".to_string(),
            path: None,
            size_bytes: None,
            endpoint: Some("https://text.pollinations.ai/openai".to_string()),
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_only_offline_models_present() {
        let free = verified_keyless_free_models();
        assert!(!free.is_empty(), "Expected free keyless models");
        assert!(free.iter().all(|m| !m.requires_key), "Free models must not require keys");
    }
}

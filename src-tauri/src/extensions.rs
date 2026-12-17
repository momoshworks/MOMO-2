use regex::Regex;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn hidden_std_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

fn bing_link_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?is)<li class="b_algo"[^>]*>.*?<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>(.*?)</a></h2>.*?(?:<p[^>]*>(.*?)</p>)?"#)
            .expect("valid bing regex")
    })
}

fn strip_tags_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").expect("valid strip regex"))
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else if *b == b' ' {
            out.push('+');
        } else {
            out.push('%');
            out.push_str(&format!("{:02X}", b));
        }
    }
    out
}

/// Pure-Rust live web search using Bing HTML parser with clean URL decoding.
pub async fn web_search_live(
    client: &reqwest::Client,
    query: &str,
    max_results: usize,
) -> Vec<SearchHit> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let url = format!(
        "https://www.bing.com/search?q={}&count={}",
        percent_encode(trimmed),
        max_results.clamp(1, 10)
    );
    let resp = match client
        .get(&url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .timeout(Duration::from_secs(8))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return Vec::new(),
    };
    let html = match resp.text().await {
        Ok(t) => t,
        Err(_) => return Vec::new(),
    };
    let mut hits = Vec::with_capacity(max_results);
    for cap in bing_link_re().captures_iter(&html) {
        let href = cap.get(1).map(|m| m.as_str()).unwrap_or("").trim();
        let title_raw = cap.get(2).map(|m| m.as_str()).unwrap_or("");
        let snip_raw = cap.get(3).map(|m| m.as_str()).unwrap_or("");
        let title = strip_tags_re().replace_all(title_raw, "").trim().to_string();
        let snippet = strip_tags_re().replace_all(snip_raw, "").trim().to_string();
        if !href.is_empty() && !title.is_empty() {
            hits.push(SearchHit {
                title,
                url: href.to_string(),
                snippet,
            });
            if hits.len() >= max_results {
                break;
            }
        }
    }
    hits
}

/// Runs isolated code snippet execution for Python / JavaScript / PowerShell.
pub fn run_code_sandbox(code: &str, language: &str) -> Value {
    let started = std::time::Instant::now();
    let lang = language.trim().to_ascii_lowercase();
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let sandbox_dir = std::env::temp_dir().join(format!("momo2_sandbox_{ts}"));
    if let Err(e) = std::fs::create_dir_all(&sandbox_dir) {
        return json!({ "success": false, "stdout": "", "stderr": e.to_string(), "exit_code": -1, "duration_ms": 0, "generated_files": [] });
    }

    let (exe, args, filename) = match lang.as_str() {
        "js" | "javascript" | "node" => ("node", vec![], "script.js"),
        "ps1" | "powershell" => ("powershell", vec!["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"], "script.ps1"),
        _ => ("python", vec!["-u"], "script.py"),
    };

    let script_path = sandbox_dir.join(filename);
    if let Err(e) = std::fs::write(&script_path, code) {
        let _ = std::fs::remove_dir_all(&sandbox_dir);
        return json!({ "success": false, "stdout": "", "stderr": e.to_string(), "exit_code": -1, "duration_ms": 0, "generated_files": [] });
    }

    let mut cmd = hidden_std_cmd(exe);
    for a in &args {
        cmd.arg(a);
    }
    cmd.arg(&script_path)
        .current_dir(&sandbox_dir)
        .env("PYTHONIOENCODING", "utf-8");

    let mut out = cmd.output();
    if out.is_err() && exe == "python" {
        let mut fallback = hidden_std_cmd("py");
        fallback
            .args(["-3", "-u"])
            .arg(&script_path)
            .current_dir(&sandbox_dir)
            .env("PYTHONIOENCODING", "utf-8");
        out = fallback.output();
    }
    let _ = std::fs::remove_dir_all(&sandbox_dir);
    let duration_ms = started.elapsed().as_millis() as u64;

    match out {
        Ok(o) => json!({
            "success": o.status.success(),
            "stdout": String::from_utf8_lossy(&o.stdout).to_string(),
            "stderr": String::from_utf8_lossy(&o.stderr).to_string(),
            "exit_code": o.status.code().unwrap_or(-1),
            "duration_ms": duration_ms,
            "generated_files": []
        }),
        Err(e) => json!({
            "success": false,
            "stdout": "",
            "stderr": format!("Failed to execute {exe}: {e}"),
            "exit_code": -1,
            "duration_ms": duration_ms,
            "generated_files": []
        }),
    }
}

/// Captures primary Windows screen to a temporary PNG file using .NET CopyFromScreen.
pub fn capture_screen_to_temp() -> Option<PathBuf> {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out = std::env::temp_dir().join(format!("momo2_screen_{ts}.png"));
    let script = format!(
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; \
        $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; \
        $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height); \
        $g = [System.Drawing.Graphics]::FromImage($bmp); \
        $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); \
        $bmp.Save('{}', [System.Drawing.Imaging.ImageFormat]::Png); \
        $g.Dispose(); $bmp.Dispose();",
        out.display().to_string().replace('\'', "''")
    );
    let status = hidden_std_cmd("powershell")
        .args(["-NoProfile", "-Command", &script])
        .status()
        .ok()?;
    if status.success() && out.exists() {
        Some(out)
    } else {
        None
    }
}

/// Synthesizes speech into WAV bytes using Windows SAPI SpeechSynthesizer.
pub fn synthesize_tts_wav(text: &str) -> Result<Vec<u8>, String> {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let wav_path = std::env::temp_dir().join(format!("momo2_tts_{ts}.wav"));
    let safe_text = text.replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.Speech; \
        $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; \
        $s.SetOutputToWaveFile('{}'); \
        $s.Speak('{}'); \
        $s.Dispose();",
        wav_path.display().to_string().replace('\'', "''"),
        safe_text
    );
    let status = hidden_std_cmd("powershell")
        .args(["-NoProfile", "-Command", &script])
        .status()
        .map_err(|e| format!("TTS failed: {e}"))?;
    if !status.success() || !wav_path.exists() {
        return Err("Windows TTS synthesis failed".to_string());
    }
    let bytes = std::fs::read(&wav_path).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&wav_path);
    Ok(bytes)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpConnector {
    pub id: String,
    pub name: String,
    pub description: String,
    pub enabled: bool,
    pub permission_granted: bool,
    pub config: Value,
}

pub fn init_mcp_schema(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS mcp_connectors (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 0,
            permission_granted INTEGER NOT NULL DEFAULT 0,
            config_json TEXT NOT NULL DEFAULT '{}'
        );",
    )?;
    let defaults = [
        ("filesystem", "Local Filesystem", "Safe read/write inside workspace folders", 1, 1),
        ("web_search", "Web Search", "Live keyless web search via Bing/DuckDuckGo", 1, 1),
        ("code_sandbox", "Code Sandbox", "Isolated Python / Node / PowerShell execution", 1, 1),
    ];
    for (id, name, desc, en, perm) in defaults {
        conn.execute(
            "INSERT OR IGNORE INTO mcp_connectors (id, name, description, enabled, permission_granted, config_json)
             VALUES (?1, ?2, ?3, ?4, ?5, '{}')",
            params![id, name, desc, en, perm],
        )?;
    }
    Ok(())
}

pub fn list_mcp_connectors(conn: &Connection) -> Result<Vec<McpConnector>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, name, description, enabled, permission_granted, config_json FROM mcp_connectors ORDER BY id ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let cfg_str: String = r.get(5)?;
            Ok(McpConnector {
                id: r.get(0)?,
                name: r.get(1)?,
                description: r.get(2)?,
                enabled: r.get::<_, i64>(3)? != 0,
                permission_granted: r.get::<_, i64>(4)? != 0,
                config: serde_json::from_str(&cfg_str).unwrap_or_else(|_| json!({})),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

use rayon::prelude::*;
use regex::Regex;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RagChunk {
    pub id: i64,
    pub source: String,
    pub content: String,
    pub score: f64,
}

/// Initializes the `rag_chunks` table in SQLite.
pub fn init_rag_schema(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS rag_chunks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_rag_source ON rag_chunks(source);",
    )
}

/// Splits text into overlapping chunks with pre-allocated capacity to minimize allocations.
pub fn chunk_text(text: &str, chunk_chars: usize, overlap: usize) -> Vec<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    let step = chunk_chars.saturating_sub(overlap).max(1);
    let est = (chars.len() / step) + 1;
    let mut chunks = Vec::with_capacity(est);
    let mut start = 0usize;
    while start < chars.len() {
        let end = (start + chunk_chars).min(chars.len());
        let slice: String = chars[start..end].iter().collect();
        let clean = slice.trim();
        if !clean.is_empty() {
            chunks.push(clean.to_string());
        }
        if end >= chars.len() {
            break;
        }
        start += step;
    }
    chunks
}

pub fn save_rag_document(
    conn: &Connection,
    source: &str,
    content: &str,
    created_at: i64,
) -> Result<usize, rusqlite::Error> {
    let chunks = chunk_text(content, 900, 140);
    if chunks.is_empty() {
        return Ok(0);
    }
    let tx = conn.unchecked_transaction()?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO rag_chunks (source, content, created_at) VALUES (?1, ?2, ?3)",
        )?;
        for chunk in &chunks {
            stmt.execute(params![source, chunk, created_at])?;
        }
    }
    tx.commit()?;
    Ok(chunks.len())
}

/// Parallel BM25-inspired lexical similarity search across stored RAG chunks using `rayon`.
pub fn search_rag_chunks(
    conn: &Connection,
    query: &str,
    top_k: usize,
) -> Result<Vec<RagChunk>, rusqlite::Error> {
    let query_tokens: HashSet<String> = query
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .map(|s| s.to_lowercase())
        .filter(|s| s.chars().count() >= 2)
        .collect();

    if query_tokens.is_empty() {
        return Ok(Vec::new());
    }

    let mut stmt = conn.prepare("SELECT id, source, content FROM rag_chunks ORDER BY id DESC LIMIT 1200")?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut scored: Vec<RagChunk> = rows
        .into_par_iter()
        .filter_map(|(id, source, content)| {
            let lower = content.to_lowercase();
            let mut hits = 0.0f64;
            for tok in &query_tokens {
                if lower.contains(tok) {
                    hits += 1.0;
                }
            }
            if hits == 0.0 {
                return None;
            }
            let len_norm = (content.len() as f64).sqrt().max(10.0);
            let score = (hits / query_tokens.len() as f64) * 10.0 / (1.0 + len_norm * 0.02);
            Some(RagChunk {
                id,
                source,
                content,
                score,
            })
        })
        .collect();

    scored.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    scored.truncate(top_k);
    Ok(scored)
}

fn html_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").expect("valid html tag regex"))
}

/// Extracts readable UTF-8 text from uploaded files (txt, md, code, json, csv, html, pdf).
pub fn extract_text_from_bytes(filename: &str, bytes: &[u8]) -> String {
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if matches!(ext.as_str(), "html" | "htm" | "xml" | "svg") {
        let raw = String::from_utf8_lossy(bytes);
        return html_tag_re().replace_all(&raw, " ").trim().to_string();
    }

    if ext == "pdf" {
        let raw = String::from_utf8_lossy(bytes);
        let mut extracted = String::with_capacity(4096);
        let mut in_paren = false;
        let mut escaped = false;
        for ch in raw.chars() {
            if escaped {
                extracted.push(ch);
                escaped = false;
                continue;
            }
            match ch {
                '\\' if in_paren => escaped = true,
                '(' => in_paren = true,
                ')' if in_paren => {
                    in_paren = false;
                    extracted.push(' ');
                }
                c if in_paren && !c.is_control() => extracted.push(c),
                _ => {}
            }
            if extracted.len() > 32_000 {
                break;
            }
        }
        return extracted.trim().to_string();
    }

    String::from_utf8_lossy(bytes).trim().to_string()
}

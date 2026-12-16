use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessageRecord {
    pub role: String,
    pub content: String,
    #[serde(default = "default_metadata_json")]
    pub metadata_json: String,
    #[serde(default)]
    pub created_at: i64,
}

fn default_metadata_json() -> String {
    "{}".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatRecord {
    pub id: String,
    pub title: String,
    pub model: String,
    pub workspace_path: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub messages: Vec<ChatMessageRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveChatInput {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub workspace_path: String,
    #[serde(default)]
    pub messages: Vec<ChatMessageRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotMetadataInput {
    pub id: String,
    pub workspace_root: String,
    pub rel_path: String,
    pub existed: bool,
    pub label: String,
    pub created_at: i64,
}

/// Thread-safe SQLite storage manager for MOMO 2 (`momo2.db`).
pub struct StorageManager {
    conn: Mutex<Connection>,
    db_path: PathBuf,
}

impl StorageManager {
    /// Opens or creates `momo2.db` at `db_path`, enables WAL mode, and initializes schema.
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create database directory: {}", e))?;
            }
        }

        let conn = Connection::open(db_path)
            .map_err(|e| format!("Failed to open SQLite database '{}': {}", db_path.display(), e))?;

        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                model TEXT NOT NULL DEFAULT '',
                workspace_path TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                seq INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_messages_conversation_seq
                ON messages(conversation_id, seq, id);

            CREATE TABLE IF NOT EXISTS snapshot_metadata (
                id TEXT PRIMARY KEY,
                workspace_root TEXT NOT NULL,
                rel_path TEXT NOT NULL,
                existed INTEGER NOT NULL,
                label TEXT NOT NULL DEFAULT 'edit',
                created_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_snapshot_workspace_time
                ON snapshot_metadata(workspace_root, created_at DESC);

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS code_sessions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                project_path TEXT NOT NULL DEFAULT '',
                messages_json TEXT NOT NULL DEFAULT '[]',
                plan_json TEXT NOT NULL DEFAULT '[]',
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS media_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
                size_bytes INTEGER NOT NULL DEFAULT 0,
                is_image INTEGER NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'upload',
                created_at INTEGER NOT NULL
            );
            ",
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {}", e))?;

        crate::rag::init_rag_schema(&conn)
            .map_err(|e| format!("Failed to initialize RAG schema: {}", e))?;
        crate::extensions::init_mcp_schema(&conn)
            .map_err(|e| format!("Failed to initialize MCP schema: {}", e))?;

        Ok(Self {
            conn: Mutex::new(conn),
            db_path: db_path.to_path_buf(),
        })
    }

    pub fn with_conn<F, R>(&self, f: F) -> Result<R, String>
    where
        F: FnOnce(&Connection) -> Result<R, rusqlite::Error>,
    {
        let guard = self
            .conn
            .lock()
            .map_err(|_| "Storage lock poisoned".to_string())?;
        f(&guard).map_err(|e| e.to_string())
    }

    #[allow(dead_code)]
    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    /// Lists all conversations ordered by `updated_at DESC` along with their ordered messages.
    pub fn list_chats(&self) -> Result<Vec<ChatRecord>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Database mutex poisoned".to_string())?;

        let mut conv_stmt = conn
            .prepare(
                "SELECT id, title, model, workspace_path, created_at, updated_at
                 FROM conversations
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("Failed to prepare conversations query: {}", e))?;

        let conv_rows = conv_stmt
            .query_map([], |row| {
                Ok(ChatRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    model: row.get(2)?,
                    workspace_path: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                    messages: Vec::new(),
                })
            })
            .map_err(|e| format!("Failed to query conversations: {}", e))?;

        let mut chats = Vec::new();
        for item in conv_rows {
            chats.push(item.map_err(|e| format!("Failed to decode conversation row: {}", e))?);
        }

        let mut msg_stmt = conn
            .prepare(
                "SELECT role, content, metadata_json, created_at
                 FROM messages
                 WHERE conversation_id = ?1
                 ORDER BY seq ASC, id ASC",
            )
            .map_err(|e| format!("Failed to prepare messages query: {}", e))?;

        for chat in &mut chats {
            let msg_rows = msg_stmt
                .query_map(params![&chat.id], |row| {
                    Ok(ChatMessageRecord {
                        role: row.get(0)?,
                        content: row.get(1)?,
                        metadata_json: row.get(2)?,
                        created_at: row.get(3)?,
                    })
                })
                .map_err(|e| format!("Failed to query messages for '{}': {}", chat.id, e))?;

            for m in msg_rows {
                chat.messages
                    .push(m.map_err(|e| format!("Failed to decode message row: {}", e))?);
            }
        }

        Ok(chats)
    }

    /// Upserts a conversation and its full message list atomically using parameterized queries.
    pub fn save_chat(&self, input: SaveChatInput) -> Result<ChatRecord, String> {
        let chat_id = input.id.trim().to_string();
        if chat_id.is_empty() {
            return Err("Chat id cannot be empty".to_string());
        }
        let title = if input.title.trim().is_empty() {
            "Untitled Chat".to_string()
        } else {
            input.title.trim().to_string()
        };

        let now = now_unix_ms();
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "Database mutex poisoned".to_string())?;

        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin SQLite transaction: {}", e))?;

        let existing_created: Option<i64> = tx
            .query_row(
                "SELECT created_at FROM conversations WHERE id = ?1",
                params![&chat_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to query existing chat: {}", e))?;

        let created_at = existing_created.unwrap_or(now);

        tx.execute(
            "INSERT INTO conversations (id, title, model, workspace_path, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET
                 title = excluded.title,
                 model = excluded.model,
                 workspace_path = excluded.workspace_path,
                 updated_at = excluded.updated_at",
            params![
                &chat_id,
                &title,
                input.model.trim(),
                input.workspace_path.trim(),
                created_at,
                now
            ],
        )
        .map_err(|e| format!("Failed to upsert conversation: {}", e))?;

        tx.execute(
            "DELETE FROM messages WHERE conversation_id = ?1",
            params![&chat_id],
        )
        .map_err(|e| format!("Failed to clear old messages: {}", e))?;

        let mut normalized_messages = Vec::with_capacity(input.messages.len());
        {
            let mut insert_msg = tx
                .prepare(
                    "INSERT INTO messages (conversation_id, role, content, metadata_json, seq, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                )
                .map_err(|e| format!("Failed to prepare message insert: {}", e))?;

            for (idx, msg) in input.messages.iter().enumerate() {
                let role = sanitize_role(&msg.role);
                let meta_json = if msg.metadata_json.trim().is_empty() {
                    "{}"
                } else {
                    msg.metadata_json.trim()
                };
                let msg_ts = if msg.created_at > 0 { msg.created_at } else { now };
                let seq = idx as i64;

                insert_msg
                    .execute(params![
                        &chat_id,
                        &role,
                        &msg.content,
                        meta_json,
                        seq,
                        msg_ts
                    ])
                    .map_err(|e| format!("Failed to insert message {}: {}", idx, e))?;

                normalized_messages.push(ChatMessageRecord {
                    role,
                    content: msg.content.clone(),
                    metadata_json: meta_json.to_string(),
                    created_at: msg_ts,
                });
            }
        }

        tx.commit()
            .map_err(|e| format!("Failed to commit chat transaction: {}", e))?;

        Ok(ChatRecord {
            id: chat_id,
            title,
            model: input.model.trim().to_string(),
            workspace_path: input.workspace_path.trim().to_string(),
            created_at,
            updated_at: now,
            messages: normalized_messages,
        })
    }

    /// Persists workspace snapshot metadata into `momo2.db`.
    pub fn record_snapshot_meta(&self, meta: &SnapshotMetadataInput) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Database mutex poisoned".to_string())?;
        conn.execute(
            "INSERT OR REPLACE INTO snapshot_metadata
             (id, workspace_root, rel_path, existed, label, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                &meta.id,
                &meta.workspace_root,
                &meta.rel_path,
                if meta.existed { 1i64 } else { 0i64 },
                &meta.label,
                meta.created_at
            ],
        )
        .map_err(|e| format!("Failed to save snapshot metadata: {}", e))?;
        Ok(())
    }

    /// Removes workspace snapshot metadata from `momo2.db` after undo.
    pub fn delete_snapshot_meta(&self, snapshot_id: &str) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Database mutex poisoned".to_string())?;
        conn.execute(
            "DELETE FROM snapshot_metadata WHERE id = ?1",
            params![snapshot_id],
        )
        .map_err(|e| format!("Failed to delete snapshot metadata: {}", e))?;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let clean_key = key.trim();
        if clean_key.is_empty() {
            return Err("Setting key cannot be empty".to_string());
        }
        let now = now_unix_ms();
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Database mutex poisoned".to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![clean_key, value, now],
        )
        .map_err(|e| format!("Failed to persist setting '{}': {}", clean_key, e))?;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let clean_key = key.trim();
        if clean_key.is_empty() {
            return Err("Setting key cannot be empty".to_string());
        }
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Database mutex poisoned".to_string())?;
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![clean_key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed to read setting '{}': {}", clean_key, e))
    }
}

fn sanitize_role(role: &str) -> String {
    match role.trim().to_ascii_lowercase().as_str() {
        "user" => "user".to_string(),
        "assistant" => "assistant".to_string(),
        "system" => "system".to_string(),
        "tool" => "tool".to_string(),
        _ => "user".to_string(),
    }
}

fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sqlite_chats_and_settings_roundtrip() {
        let db_path = std::env::temp_dir().join(format!("momo2_test_{}.db", now_unix_ms()));
        let _ = fs::remove_file(&db_path);

        let store = StorageManager::open(&db_path).expect("open db");
        let saved = store
            .save_chat(SaveChatInput {
                id: "chat-1".to_string(),
                title: "Test MOMO 2".to_string(),
                model: "momo1-pro".to_string(),
                workspace_path: "D:/tmp".to_string(),
                messages: vec![
                    ChatMessageRecord {
                        role: "user".to_string(),
                        content: "Hello'; DROP TABLE conversations;--".to_string(),
                        metadata_json: "{}".to_string(),
                        created_at: 100,
                    },
                    ChatMessageRecord {
                        role: "assistant".to_string(),
                        content: "Safe parameterized response!".to_string(),
                        metadata_json: "{}".to_string(),
                        created_at: 101,
                    },
                ],
            })
            .expect("save chat");

        assert_eq!(saved.messages.len(), 2);
        let chats = store.list_chats().expect("list chats");
        assert_eq!(chats.len(), 1);
        assert_eq!(chats[0].messages[0].content, "Hello'; DROP TABLE conversations;--");

        store.set_setting("theme", "dark").expect("set setting");
        assert_eq!(store.get_setting("theme").expect("get setting"), Some("dark".to_string()));

        drop(store);
        let _ = fs::remove_file(&db_path);
        let _ = fs::remove_file(db_path.with_extension("db-wal"));
        let _ = fs::remove_file(db_path.with_extension("db-shm"));
    }
}

use anyhow::Result;
use momo2_core::server::{resolve_base_dir, serve_http, AppState};
use momo2_core::storage::StorageManager;
use momo2_core::workspace::WorkspaceManager;
use std::net::SocketAddr;
use std::sync::Arc;

#[tokio::main]
async fn main() -> Result<()> {
    let base_dir = resolve_base_dir();
    let db_path = base_dir.join("momo2.db");
    let storage = Arc::new(
        StorageManager::open(&db_path).map_err(|e| anyhow::anyhow!("SQLite init error: {e}"))?,
    );
    let workspace = Arc::new(WorkspaceManager::default());
    let state = Arc::new(AppState::new(base_dir.clone(), storage, workspace)?);
    let addr = SocketAddr::from(([127, 0, 0, 1], 11435));

    println!("============================================================");
    println!("MOMO 2 Pure Rust Engine (Zero Python Runtime)");
    println!("Developer: Mohamed Shaaban");
    println!("Base Dir: {}", base_dir.display());
    println!("Listening: http://{addr}");
    println!("============================================================");

    serve_http(state, addr).await?;
    Ok(())
}

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};
use std::fs::{self, File};
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

pub const SNAPSHOT_DIR_NAME: &str = ".momo_snapshots";
pub const MAX_SNAPSHOTS: usize = 24;
pub const DEFAULT_LIST_LIMIT: usize = 2000;
pub const MAX_LIST_LIMIT: usize = 5000;
pub const MAX_READ_BYTES: u64 = 2 * 1024 * 1024;
pub const MAX_REPO_MAP_FILES: usize = 50;
pub const MAX_REPO_MAP_CHARS: usize = 6000;

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    ".momo_snapshots",
    "target",
    "dist",
    "__pycache__",
    ".venv",
    "venv",
];

const ZIP_EXCLUDE_DIRS: &[&str] = &["node_modules", ".git", ".momo_snapshots"];

static SNAP_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceFileEntry {
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileReadResult {
    pub rel_path: String,
    pub start_line: usize,
    pub end_line: usize,
    pub total_lines: usize,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotRecord {
    pub id: String,
    pub workspace_root: String,
    pub rel_path: String,
    pub existed: bool,
    pub content_utf8: Option<String>,
    pub content_bytes: Option<Vec<u8>>,
    pub created_at_ms: u64,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WriteFileResult {
    pub rel_path: String,
    pub bytes_written: usize,
    pub snapshot_id: String,
    pub existed_before: bool,
    pub undo_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UndoResult {
    pub success: bool,
    pub restored_path: String,
    pub action: String,
    pub snapshot_id: String,
    pub remaining_snapshots: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportZipResult {
    pub zip_path: String,
    pub files_count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoMapFileEntry {
    pub path: String,
    pub lines: usize,
    pub symbols: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoMapResult {
    pub formatted_map: String,
    pub files: Vec<RepoMapFileEntry>,
}

/// Manages an in-memory + disk-backed bounded snapshot ring buffer for workspace undo.
pub struct WorkspaceManager {
    snapshots: Mutex<VecDeque<SnapshotRecord>>,
    max_snapshots: usize,
}

impl Default for WorkspaceManager {
    fn default() -> Self {
        Self::new(MAX_SNAPSHOTS)
    }
}

impl WorkspaceManager {
    pub fn new(max_snapshots: usize) -> Self {
        Self {
            snapshots: Mutex::new(VecDeque::with_capacity(max_snapshots)),
            max_snapshots: max_snapshots.max(1),
        }
    }

    pub fn write_file_with_snapshot(
        &self,
        root: &str,
        rel_path: &str,
        content: &str,
        label: Option<&str>,
    ) -> Result<WriteFileResult, String> {
        let canon_root = validate_workspace_root(root)?;
        let clean_rel = normalize_rel_display(rel_path);
        if clean_rel.is_empty() {
            return Err("Relative file path cannot be empty".to_string());
        }
        if is_snapshot_internal_path(&clean_rel) {
            return Err("Cannot write inside .momo_snapshots directory".to_string());
        }

        let target = safe_resolve_path(&canon_root, &clean_rel, false)?;
        if target.exists() && target.is_dir() {
            return Err(format!("Target path '{}' is a directory", clean_rel));
        }

        let snapshot = capture_snapshot(&canon_root, &target, &clean_rel, label.unwrap_or("edit"))?;
        persist_snapshot_to_disk(&canon_root, &snapshot, self.max_snapshots)?;

        let undo_count = {
            let mut ring = self
                .snapshots
                .lock()
                .map_err(|_| "Workspace snapshot lock poisoned".to_string())?;
            while ring.len() >= self.max_snapshots {
                ring.pop_front();
            }
            ring.push_back(snapshot.clone());
            ring.iter()
                .filter(|s| s.workspace_root == canon_root.to_string_lossy())
                .count()
        };

        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create parent directories: {}", e))?;
        }
        fs::write(&target, content.as_bytes())
            .map_err(|e| format!("Failed to write '{}': {}", clean_rel, e))?;

        Ok(WriteFileResult {
            rel_path: clean_rel,
            bytes_written: content.len(),
            snapshot_id: snapshot.id,
            existed_before: snapshot.existed,
            undo_count,
        })
    }

    pub fn undo_last_snapshot(&self, root: &str) -> Result<UndoResult, String> {
        let canon_root = validate_workspace_root(root)?;
        let root_key = canon_root.to_string_lossy().to_string();

        // Try in-memory ring buffer first for this workspace, otherwise fall back to disk snapshots.
        let popped_mem = {
            let mut ring = self
                .snapshots
                .lock()
                .map_err(|_| "Workspace snapshot lock poisoned".to_string())?;
            let pos = ring.iter().rposition(|s| s.workspace_root == root_key);
            pos.and_then(|idx| ring.remove(idx))
        };

        let (snapshot, disk_path) = match popped_mem {
            Some(rec) => {
                let candidate = canon_root
                    .join(SNAPSHOT_DIR_NAME)
                    .join(format!("{}.json", rec.id));
                (rec, candidate.exists().then_some(candidate))
            }
            None => load_latest_disk_snapshot(&canon_root)?,
        };

        let target = safe_resolve_path(&canon_root, &snapshot.rel_path, false)?;
        let action = if snapshot.existed {
            let bytes = if let Some(ref text) = snapshot.content_utf8 {
                text.as_bytes().to_vec()
            } else if let Some(ref raw) = snapshot.content_bytes {
                raw.clone()
            } else {
                Vec::new()
            };
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to restore parent directory: {}", e))?;
            }
            fs::write(&target, &bytes)
                .map_err(|e| format!("Failed to restore '{}': {}", snapshot.rel_path, e))?;
            "restored".to_string()
        } else {
            if target.exists() && target.is_file() {
                fs::remove_file(&target)
                    .map_err(|e| format!("Failed to delete '{}': {}", snapshot.rel_path, e))?;
                cleanup_empty_parents(&target, &canon_root);
            }
            "deleted".to_string()
        };

        if let Some(path) = disk_path {
            let _ = fs::remove_file(path);
        }

        let remaining_snapshots = count_disk_snapshots(&canon_root);

        Ok(UndoResult {
            success: true,
            restored_path: snapshot.rel_path,
            action,
            snapshot_id: snapshot.id,
            remaining_snapshots,
        })
    }
}

/// Validates that `root` exists, is a directory, and returns its canonical path.
pub fn validate_workspace_root(root: &str) -> Result<PathBuf, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("Workspace root path cannot be empty".to_string());
    }
    if trimmed.contains('\0') {
        return Err("Workspace root path contains invalid NUL byte".to_string());
    }
    let path = Path::new(trimmed);
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Invalid workspace root '{}': {}", trimmed, e))?;
    if meta.file_type().is_symlink() {
        return Err("Workspace root cannot be a symbolic link".to_string());
    }
    if !meta.is_dir() {
        return Err(format!("Workspace root '{}' is not a directory", trimmed));
    }
    fs::canonicalize(path).map_err(|e| format!("Failed to canonicalize workspace root: {}", e))
}

/// Resolves a relative path safely inside `canon_root`, rejecting `..`, absolute/prefix paths,
/// and any symlink along the path or target.
pub fn safe_resolve_path(
    canon_root: &Path,
    rel_path: &str,
    must_exist: bool,
) -> Result<PathBuf, String> {
    if rel_path.contains('\0') {
        return Err("Path contains invalid NUL byte".to_string());
    }
    let normalized = rel_path.trim().replace('\\', "/");
    let stripped = normalized.trim_start_matches("./");
    if stripped.is_empty() {
        return Err("Relative path cannot be empty".to_string());
    }

    let candidate_rel = Path::new(stripped);
    let mut clean_parts = Vec::new();
    for comp in candidate_rel.components() {
        match comp {
            Component::Normal(seg) => clean_parts.push(seg),
            Component::CurDir => {}
            Component::ParentDir => {
                return Err(format!(
                    "Path traversal ('..') is forbidden: '{}'",
                    rel_path
                ));
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err(format!(
                    "Absolute or drive-prefixed paths are forbidden: '{}'",
                    rel_path
                ));
            }
        }
    }

    if clean_parts.is_empty() {
        return Err("Relative path resolved to workspace root".to_string());
    }

    // Walk component-by-component verifying no symlink exists along any prefix.
    let mut current = canon_root.to_path_buf();
    for seg in &clean_parts {
        current.push(seg);
        if let Ok(meta) = fs::symlink_metadata(&current) {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "Symlink traversal is forbidden: '{}'",
                    current.display()
                ));
            }
        }
    }

    if must_exist {
        if !current.exists() {
            return Err(format!("Path does not exist: '{}'", stripped));
        }
        let resolved = fs::canonicalize(&current)
            .map_err(|e| format!("Failed to canonicalize '{}': {}", stripped, e))?;
        if !resolved.starts_with(canon_root) {
            return Err(format!(
                "Resolved path escapes workspace jail: '{}'",
                stripped
            ));
        }
        return Ok(resolved);
    }

    // For write targets that may not exist yet, verify the deepest existing ancestor stays jailed.
    let mut probe = current.clone();
    let mut tail_rev = Vec::new();
    while !probe.exists() {
        match (probe.file_name(), probe.parent()) {
            (Some(name), Some(parent)) => {
                tail_rev.push(name.to_os_string());
                probe = parent.to_path_buf();
            }
            _ => {
                return Err(format!("Invalid target path: '{}'", stripped));
            }
        }
    }

    let canon_ancestor = fs::canonicalize(&probe)
        .map_err(|e| format!("Failed to resolve ancestor for '{}': {}", stripped, e))?;
    if !canon_ancestor.starts_with(canon_root) {
        return Err(format!("Target path escapes workspace jail: '{}'", stripped));
    }

    let mut final_path = canon_ancestor;
    for part in tail_rev.into_iter().rev() {
        final_path.push(part);
    }
    Ok(final_path)
}

/// Lists workspace files and directories up to `max_entries`, excluding skipped directories.
pub fn list_files(
    root: &str,
    subpath: Option<&str>,
    max_entries: Option<usize>,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    let canon_root = validate_workspace_root(root)?;
    let scan_root = match subpath.map(str::trim).filter(|s| !s.is_empty() && *s != ".") {
        Some(sub) => {
            let resolved = safe_resolve_path(&canon_root, sub, true)?;
            if !resolved.is_dir() {
                return Err(format!("Subpath '{}' is not a directory", sub));
            }
            resolved
        }
        None => canon_root.clone(),
    };

    let limit = max_entries.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);
    let mut entries = Vec::new();

    let walker = WalkDir::new(&scan_root)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_symlink() {
                return false;
            }
            let name = entry.file_name().to_string_lossy();
            !(entry.file_type().is_dir() && SKIP_DIRS.contains(&name.as_ref()))
        });

    for item in walker {
        let entry = match item {
            Ok(e) => e,
            Err(_) => continue,
        };
        if entry.depth() == 0 {
            continue;
        }
        let rel = match entry.path().strip_prefix(&canon_root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        let is_dir = entry.file_type().is_dir();
        let size_bytes = if is_dir {
            0
        } else {
            entry.metadata().map(|m| m.len()).unwrap_or(0)
        };
        entries.push(WorkspaceFileEntry {
            path: rel,
            is_dir,
            size_bytes,
        });
        if entries.len() >= limit {
            break;
        }
    }

    Ok(entries)
}

/// Reads an optional 1-based inclusive line range `[start_line..=end_line]` from a jailed file.
pub fn read_file_range(
    root: &str,
    rel_path: &str,
    start_line: Option<usize>,
    end_line: Option<usize>,
) -> Result<FileReadResult, String> {
    let canon_root = validate_workspace_root(root)?;
    let clean_rel = normalize_rel_display(rel_path);
    let target = safe_resolve_path(&canon_root, &clean_rel, true)?;

    let meta = fs::metadata(&target)
        .map_err(|e| format!("Failed to inspect '{}': {}", clean_rel, e))?;
    if !meta.is_file() {
        return Err(format!("'{}' is not a regular file", clean_rel));
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(format!(
            "File '{}' exceeds maximum readable size ({} bytes)",
            clean_rel, MAX_READ_BYTES
        ));
    }

    let raw = fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read UTF-8 file '{}': {}", clean_rel, e))?;
    let all_lines: Vec<&str> = raw.lines().collect();
    let total_lines = all_lines.len();

    if total_lines == 0 {
        return Ok(FileReadResult {
            rel_path: clean_rel,
            start_line: 1,
            end_line: 0,
            total_lines: 0,
            content: String::new(),
        });
    }

    let start = start_line.unwrap_or(1).max(1).min(total_lines);
    let end = end_line.unwrap_or(total_lines).max(start).min(total_lines);
    let sliced = all_lines[start - 1..end].join("\n");

    Ok(FileReadResult {
        rel_path: clean_rel,
        start_line: start,
        end_line: end,
        total_lines,
        content: sliced,
    })
}

/// Produces a clean `.zip` archive of the workspace, excluding `node_modules`, `.git`, and `.momo_snapshots`.
pub fn export_project_zip(
    root: &str,
    output_zip_path: Option<&str>,
) -> Result<ExportZipResult, String> {
    let canon_root = validate_workspace_root(root)?;
    let project_name = canon_root
        .file_name()
        .map(|n| sanitize_filename(&n.to_string_lossy()))
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "momo2-project".to_string());

    let out_path = match output_zip_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => resolve_zip_output_path(&canon_root, custom)?,
        None => std::env::temp_dir().join(format!("{}_momo2_export.zip", project_name)),
    };

    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create zip output directory: {}", e))?;
    }

    let out_canon_hint = fs::canonicalize(
        out_path
            .parent()
            .ok_or_else(|| "Invalid zip output path".to_string())?,
    )
    .map(|p| {
        out_path
            .file_name()
            .map(|f| p.join(f))
            .unwrap_or_else(|| out_path.clone())
    })
    .unwrap_or_else(|_| out_path.clone());

    let file = File::create(&out_path)
        .map_err(|e| format!("Failed to create zip '{}': {}", out_path.display(), e))?;
    let mut zip_writer = ZipWriter::new(file);
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .unix_permissions(0o644);

    let mut files_count = 0usize;
    let mut total_bytes = 0u64;

    let walker = WalkDir::new(&canon_root)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_symlink() {
                return false;
            }
            let name = entry.file_name().to_string_lossy();
            !(entry.file_type().is_dir() && ZIP_EXCLUDE_DIRS.contains(&name.as_ref()))
        });

    for item in walker {
        let entry = match item {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_file() {
            continue;
        }
        if entry.path() == out_canon_hint {
            continue;
        }
        let rel = match entry.path().strip_prefix(&canon_root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        if rel.is_empty() {
            continue;
        }

        zip_writer
            .start_file(&rel, options)
            .map_err(|e| format!("Failed to add '{}' to zip: {}", rel, e))?;
        let mut src = File::open(entry.path())
            .map_err(|e| format!("Failed to open '{}' for zip: {}", rel, e))?;
        let copied = io::copy(&mut src, &mut zip_writer)
            .map_err(|e| format!("Failed to write '{}' into zip: {}", rel, e))?;
        files_count += 1;
        total_bytes += copied;
    }

    zip_writer
        .finish()
        .map_err(|e| format!("Failed to finalize zip archive: {}", e))?;

    Ok(ExportZipResult {
        zip_path: out_path.to_string_lossy().to_string(),
        files_count,
        total_bytes,
    })
}

/// Scans HTML/CSS/JS/TS/Py/Rust files in the workspace and extracts symbol anchors.
pub fn build_repo_map(root: &str) -> Result<RepoMapResult, String> {
    let canon_root = validate_workspace_root(root)?;
    let mut files = Vec::new();
    let mut lines_out = Vec::new();
    let mut total_chars = 0usize;

    let walker = WalkDir::new(&canon_root)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_symlink() {
                return false;
            }
            let name = entry.file_name().to_string_lossy();
            !(entry.file_type().is_dir() && SKIP_DIRS.contains(&name.as_ref()))
        });

    for item in walker {
        let entry = match item {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let ext = entry
            .path()
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !is_supported_repo_map_ext(&ext) {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) if m.len() <= MAX_READ_BYTES => m,
            _ => continue,
        };
        let _ = meta;

        let rel = match entry.path().strip_prefix(&canon_root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };

        let text = match fs::read_to_string(entry.path()) {
            Ok(t) => t,
            Err(_) => continue,
        };

        let line_count = text.lines().count();
        let symbols = extract_symbols_for_ext(&ext, &text);
        let sym_suffix = if symbols.is_empty() {
            String::new()
        } else {
            format!(" | {}", symbols.join(", "))
        };
        let formatted_line = format!("- {} ({}L){}", rel, line_count, sym_suffix);

        if total_chars + formatted_line.len() + 1 > MAX_REPO_MAP_CHARS {
            break;
        }
        total_chars += formatted_line.len() + 1;
        lines_out.push(formatted_line);
        files.push(RepoMapFileEntry {
            path: rel,
            lines: line_count,
            symbols,
        });

        if files.len() >= MAX_REPO_MAP_FILES {
            break;
        }
    }

    Ok(RepoMapResult {
        formatted_map: lines_out.join("\n"),
        files,
    })
}

fn capture_snapshot(
    canon_root: &Path,
    target: &Path,
    rel_path: &str,
    label: &str,
) -> Result<SnapshotRecord, String> {
    let created_at_ms = now_millis();
    let seq = SNAP_SEQ.fetch_add(1, Ordering::Relaxed);
    let id = format!("snap_{:016}_{:04}", created_at_ms, seq % 10000);

    let (existed, content_utf8, content_bytes) = if target.exists() && target.is_file() {
        let raw = fs::read(target)
            .map_err(|e| format!("Failed to snapshot '{}': {}", rel_path, e))?;
        match String::from_utf8(raw) {
            Ok(text) => (true, Some(text), None),
            Err(err) => (true, None, Some(err.into_bytes())),
        }
    } else {
        (false, None, None)
    };

    Ok(SnapshotRecord {
        id,
        workspace_root: canon_root.to_string_lossy().to_string(),
        rel_path: rel_path.to_string(),
        existed,
        content_utf8,
        content_bytes,
        created_at_ms,
        label: label.to_string(),
    })
}

fn persist_snapshot_to_disk(
    canon_root: &Path,
    snapshot: &SnapshotRecord,
    max_snapshots: usize,
) -> Result<(), String> {
    let snap_dir = canon_root.join(SNAPSHOT_DIR_NAME);
    fs::create_dir_all(&snap_dir)
        .map_err(|e| format!("Failed to create snapshot directory: {}", e))?;

    let final_path = snap_dir.join(format!("{}.json", snapshot.id));
    let tmp_path = snap_dir.join(format!(".tmp_{}.json", snapshot.id));
    let encoded = serde_json::to_vec(snapshot)
        .map_err(|e| format!("Failed to serialize snapshot: {}", e))?;

    fs::write(&tmp_path, encoded)
        .map_err(|e| format!("Failed to write temporary snapshot: {}", e))?;
    fs::rename(&tmp_path, &final_path)
        .map_err(|e| format!("Failed to finalize snapshot file: {}", e))?;

    let mut files = list_disk_snapshot_paths(canon_root);
    if files.len() > max_snapshots {
        let excess = files.len() - max_snapshots;
        for old in files.drain(..excess) {
            let _ = fs::remove_file(old);
        }
    }
    Ok(())
}

fn list_disk_snapshot_paths(canon_root: &Path) -> Vec<PathBuf> {
    let snap_dir = canon_root.join(SNAPSHOT_DIR_NAME);
    let Ok(entries) = fs::read_dir(&snap_dir) else {
        return Vec::new();
    };
    let mut paths: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension().and_then(|s| s.to_str()) == Some("json")
                && p.file_name()
                    .and_then(|s| s.to_str())
                    .map(|n| n.starts_with("snap_"))
                    .unwrap_or(false)
        })
        .collect();
    paths.sort();
    paths
}

fn count_disk_snapshots(canon_root: &Path) -> usize {
    list_disk_snapshot_paths(canon_root).len()
}

fn load_latest_disk_snapshot(canon_root: &Path) -> Result<(SnapshotRecord, Option<PathBuf>), String> {
    let paths = list_disk_snapshot_paths(canon_root);
    let latest = paths
        .last()
        .cloned()
        .ok_or_else(|| "No workspace snapshots available to undo".to_string())?;
    let raw = fs::read_to_string(&latest)
        .map_err(|e| format!("Failed to read snapshot '{}': {}", latest.display(), e))?;
    let record: SnapshotRecord = serde_json::from_str(&raw)
        .map_err(|e| format!("Corrupted snapshot '{}': {}", latest.display(), e))?;
    Ok((record, Some(latest)))
}

fn cleanup_empty_parents(file_path: &Path, canon_root: &Path) {
    let mut current = file_path.parent();
    while let Some(dir) = current {
        if dir == canon_root {
            break;
        }
        match fs::read_dir(dir) {
            Ok(mut iter) => {
                if iter.next().is_some() || fs::remove_dir(dir).is_err() {
                    break;
                }
                current = dir.parent();
            }
            Err(_) => break,
        }
    }
}

fn resolve_zip_output_path(canon_root: &Path, raw_out: &str) -> Result<PathBuf, String> {
    if raw_out.contains('\0') {
        return Err("Output zip path contains invalid NUL byte".to_string());
    }
    let path = Path::new(raw_out);
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Output zip path cannot contain '..'".to_string());
    }
    if path.is_absolute() {
        let mut resolved = if path.extension().and_then(|s| s.to_str()) == Some("zip") {
            path.to_path_buf()
        } else {
            path.with_extension("zip")
        };
        if let Some(parent) = resolved.parent() {
            if parent.exists() {
                if let Ok(canon_parent) = fs::canonicalize(parent) {
                    if let Some(fname) = resolved.file_name() {
                        resolved = canon_parent.join(fname);
                    }
                }
            }
        }
        Ok(resolved)
    } else {
        let mut resolved = safe_resolve_path(canon_root, raw_out, false)?;
        if resolved.extension().and_then(|s| s.to_str()) != Some("zip") {
            resolved.set_extension("zip");
        }
        Ok(resolved)
    }
}

fn normalize_rel_display(raw: &str) -> String {
    raw.trim()
        .replace('\\', "/")
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_string()
}

fn is_snapshot_internal_path(rel_posix: &str) -> bool {
    rel_posix == SNAPSHOT_DIR_NAME
        || rel_posix.starts_with(&format!("{}/", SNAPSHOT_DIR_NAME))
}

fn sanitize_filename(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_supported_repo_map_ext(ext: &str) -> bool {
    matches!(
        ext,
        "html" | "htm" | "css" | "scss" | "js" | "jsx" | "ts" | "tsx" | "mjs" | "py" | "rs"
    )
}

struct RepoRegexes {
    html_id: Option<Regex>,
    html_class: Option<Regex>,
    css_sel: Option<Regex>,
    js_class: Option<Regex>,
    js_fn: Option<Regex>,
    js_const: Option<Regex>,
    ts_type: Option<Regex>,
    py_sym: Option<Regex>,
    rs_fn: Option<Regex>,
    rs_type: Option<Regex>,
    rs_impl: Option<Regex>,
}

fn repo_regexes() -> &'static RepoRegexes {
    static REGEXES: OnceLock<RepoRegexes> = OnceLock::new();
    REGEXES.get_or_init(|| RepoRegexes {
        html_id: Regex::new(r#"\bid=["']([^"']+)["']"#).ok(),
        html_class: Regex::new(r#"\bclass=["']([^"']+)["']"#).ok(),
        css_sel: Regex::new(r"(?m)(?:^|[\s,}])([#.][A-Za-z_-][A-Za-z0-9_-]*)").ok(),
        js_class: Regex::new(r"\bclass\s+([A-Za-z_$][A-Za-z0-9_$]*)").ok(),
        js_fn: Regex::new(
            r"\b(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)",
        )
        .ok(),
        js_const: Regex::new(r"(?m)^(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=").ok(),
        ts_type: Regex::new(r"(?m)^(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)")
            .ok(),
        py_sym: Regex::new(r"(?m)^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)").ok(),
        rs_fn: Regex::new(
            r"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)",
        )
        .ok(),
        rs_type: Regex::new(
            r"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|mod)\s+([A-Za-z_][A-Za-z0-9_]*)",
        )
        .ok(),
        rs_impl: Regex::new(r"(?m)^\s*impl(?:<[^>]+>)?\s+(?:[A-Za-z0-9_:<>]+\s+for\s+)?([A-Za-z_][A-Za-z0-9_]*)").ok(),
    })
}

fn push_unique_symbol(
    out: &mut Vec<String>,
    seen: &mut HashSet<String>,
    sym: String,
    limit: usize,
) {
    if out.len() >= limit {
        return;
    }
    if seen.insert(sym.clone()) {
        out.push(sym);
    }
}

fn collect_captures(
    re: Option<&Regex>,
    text: &str,
    prefix: &str,
    out: &mut Vec<String>,
    seen: &mut HashSet<String>,
    limit: usize,
) {
    let Some(regex) = re else {
        return;
    };
    for caps in regex.captures_iter(text) {
        if out.len() >= limit {
            break;
        }
        if let Some(m) = caps.get(1) {
            push_unique_symbol(out, seen, format!("{}{}", prefix, m.as_str()), limit);
        }
    }
}

fn extract_symbols_for_ext(ext: &str, text: &str) -> Vec<String> {
    const LIMIT: usize = 12;
    let rx = repo_regexes();
    let mut out = Vec::new();
    let mut seen = HashSet::new();

    match ext {
        "html" | "htm" => {
            collect_captures(rx.html_id.as_ref(), text, "#", &mut out, &mut seen, LIMIT);
            if let Some(regex) = rx.html_class.as_ref() {
                for caps in regex.captures_iter(text) {
                    if out.len() >= LIMIT {
                        break;
                    }
                    if let Some(m) = caps.get(1) {
                        for cls in m.as_str().split_whitespace().take(3) {
                            push_unique_symbol(&mut out, &mut seen, format!(".{}", cls), LIMIT);
                        }
                    }
                }
            }
        }
        "css" | "scss" => {
            collect_captures(rx.css_sel.as_ref(), text, "", &mut out, &mut seen, LIMIT);
        }
        "js" | "jsx" | "ts" | "tsx" | "mjs" => {
            collect_captures(rx.js_class.as_ref(), text, "class:", &mut out, &mut seen, LIMIT);
            collect_captures(rx.js_fn.as_ref(), text, "fn:", &mut out, &mut seen, LIMIT);
            collect_captures(rx.ts_type.as_ref(), text, "type:", &mut out, &mut seen, LIMIT);
            collect_captures(rx.js_const.as_ref(), text, "const:", &mut out, &mut seen, LIMIT);
        }
        "py" => {
            collect_captures(rx.py_sym.as_ref(), text, "py:", &mut out, &mut seen, LIMIT);
        }
        "rs" => {
            collect_captures(rx.rs_type.as_ref(), text, "type:", &mut out, &mut seen, LIMIT);
            collect_captures(rx.rs_fn.as_ref(), text, "fn:", &mut out, &mut seen, LIMIT);
            collect_captures(rx.rs_impl.as_ref(), text, "impl:", &mut out, &mut seen, LIMIT);
        }
        _ => {}
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_ws(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("momo2_ws_test_{}_{}", tag, now_millis()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp workspace");
        dir
    }

    #[test]
    fn test_path_jail_blocks_traversal_and_absolute() {
        let root_dir = make_temp_ws("jail");
        let canon = validate_workspace_root(root_dir.to_string_lossy().as_ref()).expect("valid root");
        assert!(safe_resolve_path(&canon, "../secret.txt", false).is_err());
        assert!(safe_resolve_path(&canon, "a/../../secret.txt", false).is_err());
        assert!(safe_resolve_path(&canon, "/etc/passwd", false).is_err());
        assert!(safe_resolve_path(&canon, "C:\\Windows\\win.ini", false).is_err());
        assert!(safe_resolve_path(&canon, "src/index.ts", false).is_ok());
        let _ = fs::remove_dir_all(&root_dir);
    }

    #[test]
    fn test_write_snapshot_undo_and_zip_and_repomap() {
        let root_dir = make_temp_ws("ops");
        let root_str = root_dir.to_string_lossy().to_string();
        let mgr = WorkspaceManager::new(5);

        // Excluded dir should not show up in list_files or zip
        fs::create_dir_all(root_dir.join("node_modules/pkg")).expect("nm dir");
        fs::write(root_dir.join("node_modules/pkg/index.js"), "ignored").expect("nm file");

        let w1 = mgr
            .write_file_with_snapshot(&root_str, "src/app.ts", "export function hello() {}\nconst x = 1;\n", Some("create"))
            .expect("write new file");
        assert!(!w1.existed_before);

        let w2 = mgr
            .write_file_with_snapshot(&root_str, "src/app.ts", "export function hello() { return 42; }\n", Some("edit"))
            .expect("overwrite file");
        assert!(w2.existed_before);

        let listed = list_files(&root_str, None, None).expect("list files");
        assert!(listed.iter().any(|e| e.path == "src/app.ts"));
        assert!(!listed.iter().any(|e| e.path.contains("node_modules")));

        let read_res = read_file_range(&root_str, "src/app.ts", Some(1), Some(1)).expect("read");
        assert!(read_res.content.contains("return 42"));

        let map = build_repo_map(&root_str).expect("repo map");
        assert!(map.formatted_map.contains("fn:hello"));

        let zip_res = export_project_zip(&root_str, None).expect("export zip");
        assert_eq!(zip_res.files_count, 1);
        let _ = fs::remove_file(&zip_res.zip_path);

        // Undo edit -> restores first content
        let u1 = mgr.undo_last_snapshot(&root_str).expect("undo 1");
        assert_eq!(u1.action, "restored");
        let after_u1 = read_file_range(&root_str, "src/app.ts", None, None).expect("read after undo1");
        assert!(after_u1.content.contains("const x = 1"));

        // Undo creation -> deletes file
        let u2 = mgr.undo_last_snapshot(&root_str).expect("undo 2");
        assert_eq!(u2.action, "deleted");
        assert!(!root_dir.join("src/app.ts").exists());

        let _ = fs::remove_dir_all(&root_dir);
    }
}

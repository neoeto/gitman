use crate::config::store::{now_unix_secs, Preferences, RepoEntry, RepoGroup, TabEntry, WorkspaceConfig};
use crate::error::{AppError, AppResult};
use crate::git::auth::{
    approve_https_credentials, persist_repo_ssh_command, AuthEnvGuard, GitAuthInput,
};
use crate::git::env::GitEnvInfo;
use crate::git::gix_reader::inspect_repo_dirs;
use crate::git::runner::RunOptions;
use crate::git::watch::RepoWatcher;
use crate::state::AppState;
use crate::window::effects::apply_window_glass;
use serde::Serialize;
use std::fs;
use std::path::Path;
use tauri::ipc::Channel;
use tauri::{AppHandle, State, WebviewWindow};
use tokio_util::sync::CancellationToken;

#[tauri::command]
pub fn get_workspace_config(state: State<'_, AppState>) -> WorkspaceConfig {
    state.config.read().unwrap().clone()
}

#[tauri::command]
pub fn get_git_env(state: State<'_, AppState>) -> Option<GitEnvInfo> {
    state.ensure_git_env()
}

#[tauri::command]
pub fn set_custom_git_path(
    state: State<'_, AppState>,
    custom_path: Option<String>,
) -> AppResult<GitEnvInfo> {
    let info = state.refresh_git_env(custom_path.clone())?;
    {
        let mut cfg = state.config.write().unwrap();
        cfg.preferences.custom_git_path = custom_path;
    }
    state.save_config()?;
    Ok(info)
}

#[tauri::command]
pub fn update_preferences(
    window: WebviewWindow,
    state: State<'_, AppState>,
    preferences: Preferences,
) -> AppResult<Preferences> {
    let need_glass_update = {
        let mut cfg = state.config.write().unwrap();
        let changed = cfg.preferences.glass_mode != preferences.glass_mode
            || cfg.preferences.theme != preferences.theme;
        cfg.preferences = preferences.clone();
        changed
    };
    if need_glass_update {
        apply_window_glass(&window, &preferences.glass_mode, &preferences.theme);
    }
    state.save_config()?;
    Ok(preferences)
}

#[tauri::command]
pub fn open_repository(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    group_id: Option<String>,
) -> AppResult<RepoEntry> {
    let dirs = inspect_repo_dirs(Path::new(&path))?;
    let root_str = dirs.worktree_root.to_string_lossy().to_string();
    let common_str = dirs.common_dir.to_string_lossy().to_string();
    let name = dirs
        .worktree_root
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| root_str.clone());

    let entry = {
        let mut cfg = state.config.write().unwrap();
        if let Some(existing) = cfg.repos.iter_mut().find(|r| r.path == root_str) {
            existing.last_opened_at = now_unix_secs();
            existing.common_dir = common_str.clone();
            existing.clone()
        } else {
            let new_entry = RepoEntry {
                id: format!("repo-{}", now_unix_secs()),
                name: name.clone(),
                path: root_str.clone(),
                common_dir: common_str.clone(),
                group_id,
                favorite: false,
                last_opened_at: now_unix_secs(),
            };
            cfg.repos.push(new_entry.clone());
            new_entry
        }
    };
    state.save_config()?;

    // Watch active repo
    if let Some(w) = RepoWatcher::start(app, dirs.worktree_root, dirs.common_dir) {
        *state.watcher.lock().unwrap() = Some(w);
    }

    Ok(entry)
}

#[tauri::command]
pub fn watch_repo(app: AppHandle, state: State<'_, AppState>, path: String) -> AppResult<()> {
    let dirs = inspect_repo_dirs(Path::new(&path))?;
    if let Some(w) = RepoWatcher::start(app, dirs.worktree_root, dirs.common_dir) {
        *state.watcher.lock().unwrap() = Some(w);
    }
    Ok(())
}

#[tauri::command]
pub fn remove_repository(state: State<'_, AppState>, path: String) -> AppResult<()> {
    {
        let mut cfg = state.config.write().unwrap();
        cfg.repos.retain(|r| r.path != path);
        cfg.tabs.retain(|t| t.path != path);
        if cfg
            .active_tab_id
            .as_ref()
            .is_some_and(|id| !cfg.tabs.iter().any(|t| &t.id == id))
        {
            cfg.active_tab_id = cfg.tabs.first().map(|t| t.id.clone());
        }
    }
    state.save_config()
}

#[tauri::command]
pub fn save_tabs(
    state: State<'_, AppState>,
    tabs: Vec<TabEntry>,
    active_tab_id: Option<String>,
) -> AppResult<()> {
    {
        let mut cfg = state.config.write().unwrap();
        cfg.tabs = tabs;
        cfg.active_tab_id = active_tab_id;
    }
    state.save_config()
}

#[tauri::command]
pub fn save_groups(state: State<'_, AppState>, groups: Vec<RepoGroup>) -> AppResult<()> {
    {
        let mut cfg = state.config.write().unwrap();
        cfg.groups = groups;
    }
    state.save_config()
}

#[tauri::command]
pub fn update_repo_meta(
    state: State<'_, AppState>,
    path: String,
    group_id: Option<String>,
    favorite: Option<bool>,
) -> AppResult<()> {
    {
        let mut cfg = state.config.write().unwrap();
        if let Some(r) = cfg.repos.iter_mut().find(|r| r.path == path) {
            r.group_id = group_id;
            if let Some(fav) = favorite {
                r.favorite = fav;
            }
        }
    }
    state.save_config()
}

#[tauri::command]
pub async fn init_repository(state: State<'_, AppState>, path: String) -> AppResult<String> {
    let runner = state.runner()?;
    std::fs::create_dir_all(&path)?;
    runner
        .run_args(Path::new(&path), vec!["init".into(), "-b".into(), "main".into()])
        .await?;
    Ok(path)
}

pub fn build_clone_args(
    url: &str,
    target_dir: &str,
    branch: Option<&str>,
    depth: Option<u32>,
    recurse_submodules: bool,
) -> AppResult<Vec<String>> {
    let url_trim = url.trim();
    if url_trim.is_empty() || url_trim.starts_with('-') {
        return Err(AppError::InvalidInput("Invalid repository URL".into()));
    }
    let target_trim = target_dir.trim();
    if target_trim.is_empty() || target_trim.starts_with('-') {
        return Err(AppError::InvalidInput("Invalid target directory".into()));
    }

    let mut args = vec!["clone".into(), "--progress".into()];
    if let Some(b) = branch.map(str::trim).filter(|s| !s.is_empty()) {
        if b.starts_with('-') {
            return Err(AppError::InvalidInput("Invalid branch name".into()));
        }
        args.push("--branch".into());
        args.push(b.to_string());
    }
    if let Some(d) = depth.filter(|&n| n > 0) {
        args.push("--depth".into());
        args.push(d.to_string());
    }
    if recurse_submodules {
        args.push("--recurse-submodules".into());
    }
    args.push("--".into());
    args.push(url_trim.to_string());
    args.push(target_trim.to_string());
    Ok(args)
}

#[tauri::command]
pub async fn clone_repository(
    state: State<'_, AppState>,
    job_id: String,
    url: String,
    target_dir: String,
    branch: Option<String>,
    depth: Option<u32>,
    recurse_submodules: Option<bool>,
    auth: Option<GitAuthInput>,
    on_progress: Channel<String>,
) -> AppResult<String> {
    let runner = state.runner()?;
    let target_path = Path::new(target_dir.trim());
    if target_path.exists() {
        let non_empty = target_path.is_file()
            || fs::read_dir(target_path)
                .map(|mut it| it.next().is_some())
                .unwrap_or(true);
        if non_empty {
            return Err(AppError::InvalidInput(format!(
                "Target path already exists and is not empty: {}",
                target_path.display()
            )));
        }
    } else if let Some(parent) = target_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)?;
        }
    }

    let args = build_clone_args(
        &url,
        &target_dir,
        branch.as_deref(),
        depth,
        recurse_submodules.unwrap_or(false),
    )?;
    let auth_guard = AuthEnvGuard::prepare(auth.as_ref())?;

    let token = CancellationToken::new();
    state.active_jobs.insert(job_id.clone(), token.clone());

    let res = runner
        .run_streaming(
            RunOptions {
                cwd: None,
                args,
                env: auth_guard.env.clone(),
                non_interactive: true,
                cancel: Some(token),
                ..Default::default()
            },
            |line| {
                let _ = on_progress.send(line);
            },
        )
        .await;

    state.active_jobs.remove(&job_id);
    res?;

    if let Some(ref auth_in) = auth {
        approve_https_credentials(&runner, &url, auth_in).await;
        if auth_in.save_credentials.unwrap_or(false) {
            if let Some(ssh_cmd) = auth_guard.ssh_command_for_config() {
                let _ = persist_repo_ssh_command(&runner, Path::new(&target_dir), ssh_cmd).await;
            }
        }
    }

    Ok(target_dir)
}

#[tauri::command]
pub fn cancel_job(state: State<'_, AppState>, job_id: String) {
    if let Some((_, token)) = state.active_jobs.remove(&job_id) {
        token.cancel();
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedBackgroundImage {
    pub file_name: String,
    pub data_url: String,
}

const MAX_BG_IMAGE_BYTES: usize = 20 * 1024 * 1024;

fn mime_for_ext(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        "avif" => Some("image/avif"),
        _ => None,
    }
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let has_b1 = i + 1 < input.len();
        let has_b2 = i + 2 < input.len();
        let b1 = if has_b1 { input[i + 1] as u32 } else { 0 };
        let b2 = if has_b2 { input[i + 2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if has_b1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if has_b2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

fn is_safe_filename(name: &str) -> bool {
    !name.is_empty()
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && name != "."
}

#[tauri::command]
pub fn import_background_image(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<ImportedBackgroundImage> {
    let src = Path::new(&path);
    if !src.is_file() {
        return Err(AppError::InvalidInput("Selected image file does not exist".into()));
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = mime_for_ext(&ext).ok_or_else(|| {
        AppError::InvalidInput("Unsupported image format (use PNG, JPG, WebP, GIF, BMP, or AVIF)".into())
    })?;

    let meta = fs::metadata(src)?;
    if meta.len() as usize > MAX_BG_IMAGE_BYTES {
        return Err(AppError::InvalidInput("Background image exceeds 20 MB limit".into()));
    }

    let bytes = fs::read(src)?;
    if bytes.len() > MAX_BG_IMAGE_BYTES {
        return Err(AppError::InvalidInput("Background image exceeds 20 MB limit".into()));
    }

    let bg_dir = state.store.backgrounds_dir();
    fs::create_dir_all(&bg_dir)?;

    // Clean up previous custom.* files so the directory stays tidy
    if let Ok(entries) = fs::read_dir(&bg_dir) {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                if name.starts_with("custom.") {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }

    let file_name = format!("custom.{}", ext);
    let dest = bg_dir.join(&file_name);
    fs::write(&dest, &bytes)?;

    let data_url = format!("data:{};base64,{}", mime, encode_base64(&bytes));
    Ok(ImportedBackgroundImage {
        file_name,
        data_url,
    })
}

#[tauri::command]
pub fn load_background_image(
    state: State<'_, AppState>,
    file_name: Option<String>,
) -> AppResult<Option<ImportedBackgroundImage>> {
    let bg_dir = state.store.backgrounds_dir();
    if !bg_dir.is_dir() {
        return Ok(None);
    }

    let resolved_name = if let Some(name) = file_name.filter(|s| !s.is_empty()) {
        if !is_safe_filename(&name) {
            return Ok(None);
        }
        name
    } else {
        let found = fs::read_dir(&bg_dir)
            .ok()
            .and_then(|entries| {
                entries.flatten().find_map(|entry| {
                    let fname = entry.file_name().to_str()?.to_string();
                    if fname.starts_with("custom.") && entry.path().is_file() {
                        Some(fname)
                    } else {
                        None
                    }
                })
            });
        match found {
            Some(n) => n,
            None => return Ok(None),
        }
    };

    let target = bg_dir.join(&resolved_name);
    if !target.is_file() {
        return Ok(None);
    }

    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match mime_for_ext(&ext) {
        Some(m) => m,
        None => return Ok(None),
    };

    let bytes = fs::read(&target)?;
    if bytes.len() > MAX_BG_IMAGE_BYTES {
        return Ok(None);
    }
    let data_url = format!("data:{};base64,{}", mime, encode_base64(&bytes));
    Ok(Some(ImportedBackgroundImage {
        file_name: resolved_name,
        data_url,
    }))
}

#[tauri::command]
pub fn get_git_command_logs(
    state: State<'_, AppState>,
) -> Vec<crate::git::runner::GitLogEntry> {
    state.cmd_log.list()
}

#[tauri::command]
pub fn clear_git_command_logs(state: State<'_, AppState>) {
    state.cmd_log.clear();
}

#[cfg(test)]
mod tests {
    use super::{build_clone_args, encode_base64, is_safe_filename};

    #[test]
    fn base64_encodes_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn safe_filename_rejects_traversal() {
        assert!(is_safe_filename("custom.png"));
        assert!(!is_safe_filename(""));
        assert!(!is_safe_filename("../secret.png"));
        assert!(!is_safe_filename("a/b.png"));
        assert!(!is_safe_filename("a\\b.png"));
    }

    #[test]
    fn builds_and_validates_clone_args() {
        let args = build_clone_args(
            "https://github.com/org/repo.git",
            "/tmp/repo",
            Some("develop"),
            Some(1),
            true,
        )
        .unwrap();
        assert_eq!(
            args,
            vec![
                "clone",
                "--progress",
                "--branch",
                "develop",
                "--depth",
                "1",
                "--recurse-submodules",
                "--",
                "https://github.com/org/repo.git",
                "/tmp/repo",
            ]
        );

        assert!(build_clone_args("-u/evil", "/tmp/repo", None, None, false).is_err());
        assert!(build_clone_args("https://example.com/a.git", "-bad", None, None, false).is_err());
        assert!(
            build_clone_args("https://example.com/a.git", "/tmp/a", Some("-x"), None, false)
                .is_err()
        );
    }
}

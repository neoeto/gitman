use crate::config::store::{now_unix_secs, Preferences, RepoEntry, RepoGroup, TabEntry, WorkspaceConfig};
use crate::error::{AppError, AppResult};
use crate::git::env::GitEnvInfo;
use crate::git::gix_reader::inspect_repo_dirs;
use crate::git::runner::RunOptions;
use crate::git::watch::RepoWatcher;
use crate::state::AppState;
use crate::window::effects::apply_window_glass;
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
    state.git_env.read().unwrap().clone()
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
    apply_window_glass(&window, &preferences.glass_mode, &preferences.theme);
    {
        let mut cfg = state.config.write().unwrap();
        cfg.preferences = preferences.clone();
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

#[tauri::command]
pub async fn clone_repository(
    state: State<'_, AppState>,
    job_id: String,
    url: String,
    target_dir: String,
    on_progress: Channel<String>,
) -> AppResult<String> {
    let runner = state.runner()?;
    let url_trim = url.trim();
    if url_trim.is_empty() || url_trim.starts_with('-') {
        return Err(AppError::InvalidInput("Invalid repository URL".into()));
    }

    let token = CancellationToken::new();
    state.active_jobs.insert(job_id.clone(), token.clone());

    let res = runner
        .run_streaming(
            RunOptions {
                cwd: None,
                args: vec![
                    "clone".into(),
                    "--progress".into(),
                    "--".into(),
                    url_trim.to_string(),
                    target_dir.clone(),
                ],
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
    Ok(target_dir)
}

#[tauri::command]
pub fn cancel_job(state: State<'_, AppState>, job_id: String) {
    if let Some((_, token)) = state.active_jobs.remove(&job_id) {
        token.cancel();
    }
}

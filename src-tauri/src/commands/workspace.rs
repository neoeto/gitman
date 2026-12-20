use crate::config::store::{
    next_unique_id, now_unix_secs, Preferences, RepoEntry, RepoGroup, TabEntry, WorkspaceConfig,
};
use crate::error::{AppError, AppResult};
use crate::git::auth::{
    approve_https_credentials, persist_repo_ssh_command, AuthEnvGuard, GitAuthInput,
};
use crate::git::env::GitEnvInfo;
use crate::git::gix_reader::inspect_repo_dirs;
use crate::git::parse::parse_status_v2_z;
use crate::git::runner::{GitRunner, RunOptions};
use crate::git::watch::RepoWatcher;
use crate::state::AppState;
use crate::window::effects::apply_window_glass;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, State, WebviewWindow};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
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
        let valid_group_id = group_id.filter(|gid| cfg.groups.iter().any(|g| &g.id == gid));
        if let Some(existing) = cfg.repos.iter_mut().find(|r| r.path == root_str) {
            existing.last_opened_at = now_unix_secs();
            existing.common_dir = common_str.clone();
            if valid_group_id.is_some() {
                existing.group_id = valid_group_id;
            }
            existing.clone()
        } else {
            let new_entry = RepoEntry {
                id: next_unique_id("repo"),
                name: name.clone(),
                path: root_str.clone(),
                common_dir: common_str.clone(),
                group_id: valid_group_id,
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
    {
        let guard = state.watcher.lock().unwrap();
        if let Some(ref existing) = *guard {
            if existing.path == dirs.worktree_root && existing.common_dir == dirs.common_dir {
                return Ok(());
            }
        }
    }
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoOrderUpdate {
    pub path: String,
    pub group_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredRepo {
    pub name: String,
    pub path: String,
    pub rel_path: String,
    pub parent_folder: String,
    pub already_added: bool,
    pub is_worktree: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRepoItem {
    pub path: String,
    pub group_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSummary {
    pub path: String,
    pub exists: bool,
    pub valid_repo: bool,
    pub branch: Option<String>,
    pub detached: bool,
    pub head_short: Option<String>,
    pub dirty_count: usize,
    pub conflict_count: usize,
    pub ahead: u32,
    pub behind: u32,
}

pub fn apply_save_groups(cfg: &mut WorkspaceConfig, groups: Vec<RepoGroup>) {
    let valid_ids: HashSet<String> = groups.iter().map(|g| g.id.clone()).collect();
    cfg.groups = groups;
    for repo in &mut cfg.repos {
        if let Some(ref gid) = repo.group_id {
            if !valid_ids.contains(gid) {
                repo.group_id = None;
            }
        }
    }
}

pub fn apply_reorder_repositories(cfg: &mut WorkspaceConfig, items: Vec<RepoOrderUpdate>) {
    let valid_group_ids: HashSet<String> = cfg.groups.iter().map(|g| g.id.clone()).collect();
    let mut by_path: HashMap<String, RepoEntry> = cfg
        .repos
        .drain(..)
        .map(|r| (r.path.clone(), r))
        .collect();
    let mut reordered = Vec::with_capacity(by_path.len());

    for item in items {
        if let Some(mut entry) = by_path.remove(&item.path) {
            entry.group_id = item
                .group_id
                .filter(|gid| valid_group_ids.contains(gid));
            reordered.push(entry);
        }
    }

    // Preserve any repositories omitted from the payload in deterministic order
    if !by_path.is_empty() {
        let mut leftovers: Vec<RepoEntry> = by_path.into_values().collect();
        leftovers.sort_by(|a, b| a.id.cmp(&b.id));
        reordered.extend(leftovers);
    }

    cfg.repos = reordered;
}

#[tauri::command]
pub fn save_groups(state: State<'_, AppState>, groups: Vec<RepoGroup>) -> AppResult<()> {
    {
        let mut cfg = state.config.write().unwrap();
        apply_save_groups(&mut cfg, groups);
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
        let valid_group_id = group_id.filter(|gid| cfg.groups.iter().any(|g| &g.id == gid));
        if let Some(r) = cfg.repos.iter_mut().find(|r| r.path == path) {
            r.group_id = valid_group_id;
            if let Some(fav) = favorite {
                r.favorite = fav;
            }
        }
    }
    state.save_config()
}

#[tauri::command]
pub fn set_repo_favorite(
    state: State<'_, AppState>,
    path: String,
    favorite: bool,
) -> AppResult<()> {
    {
        let mut cfg = state.config.write().unwrap();
        if let Some(r) = cfg.repos.iter_mut().find(|r| r.path == path) {
            r.favorite = favorite;
        }
    }
    state.save_config()
}

#[tauri::command]
pub fn move_repo_to_group(
    state: State<'_, AppState>,
    path: String,
    group_id: Option<String>,
) -> AppResult<()> {
    {
        let mut cfg = state.config.write().unwrap();
        let valid_group_id = group_id.filter(|gid| cfg.groups.iter().any(|g| &g.id == gid));
        if let Some(r) = cfg.repos.iter_mut().find(|r| r.path == path) {
            r.group_id = valid_group_id;
        }
    }
    state.save_config()
}

#[tauri::command]
pub fn reorder_repositories(
    state: State<'_, AppState>,
    items: Vec<RepoOrderUpdate>,
) -> AppResult<Vec<RepoEntry>> {
    let result = {
        let mut cfg = state.config.write().unwrap();
        apply_reorder_repositories(&mut cfg, items);
        cfg.repos.clone()
    };
    state.save_config()?;
    Ok(result)
}

#[tauri::command]
pub fn relocate_repository(
    app: AppHandle,
    state: State<'_, AppState>,
    old_path: String,
    new_path: String,
) -> AppResult<RepoEntry> {
    let dirs = inspect_repo_dirs(Path::new(&new_path))?;
    let root_str = dirs.worktree_root.to_string_lossy().to_string();
    let common_str = dirs.common_dir.to_string_lossy().to_string();
    let name = dirs
        .worktree_root
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| root_str.clone());

    let (updated, should_rewatch) = {
        let mut cfg = state.config.write().unwrap();
        if root_str != old_path && cfg.repos.iter().any(|r| r.path == root_str) {
            return Err(AppError::InvalidInput(format!(
                "Repository already exists in workspace: {}",
                root_str
            )));
        }
        let repo = cfg
            .repos
            .iter_mut()
            .find(|r| r.path == old_path)
            .ok_or_else(|| AppError::Repo(format!("Repository not found: {}", old_path)))?;
        repo.path = root_str.clone();
        repo.common_dir = common_str.clone();
        repo.name = name.clone();
        let entry_clone = repo.clone();

        let mut active_matches = false;
        let active_id = cfg.active_tab_id.clone();
        for tab in &mut cfg.tabs {
            if tab.path == old_path {
                tab.path = root_str.clone();
                tab.label = name.clone();
                tab.is_worktree = dirs.is_worktree;
                if active_id.as_deref() == Some(tab.id.as_str()) {
                    active_matches = true;
                }
            }
        }
        (entry_clone, active_matches)
    };

    state.save_config()?;

    if should_rewatch {
        if let Some(w) = RepoWatcher::start(app, dirs.worktree_root, dirs.common_dir) {
            *state.watcher.lock().unwrap() = Some(w);
        }
    }

    Ok(updated)
}

const SKIP_SCAN_DIRS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    ".next",
    ".nuxt",
    ".venv",
    "venv",
    "__pycache__",
    "vendor",
    ".cargo",
    ".cache",
    ".gradle",
    ".idea",
    ".vscode",
    "Pods",
    "Library",
];

const MAX_SCAN_RESULTS: usize = 500;

fn normalize_path_key(p: &Path) -> String {
    fs::canonicalize(p)
        .unwrap_or_else(|_| p.to_path_buf())
        .to_string_lossy()
        .to_string()
}

pub fn scan_git_repositories_sync(
    root: &Path,
    max_depth: usize,
    existing_keys: &HashSet<String>,
) -> AppResult<Vec<DiscoveredRepo>> {
    if !root.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Directory does not exist: {}",
            root.display()
        )));
    }

    let root_canon = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let mut visited: HashSet<PathBuf> = HashSet::new();
    let mut found: Vec<DiscoveredRepo> = Vec::new();
    let mut found_keys: HashSet<String> = HashSet::new();

    // Stack of (dir_path, depth)
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        if found.len() >= MAX_SCAN_RESULTS {
            break;
        }
        let canon = fs::canonicalize(&dir).unwrap_or_else(|_| dir.clone());
        if !visited.insert(canon.clone()) {
            continue;
        }

        // Check if this directory is itself a Git repository
        if dir.join(".git").exists() {
            if let Ok(info) = inspect_repo_dirs(&dir) {
                let path_str = info.worktree_root.to_string_lossy().to_string();
                let key = normalize_path_key(&info.worktree_root);
                if found_keys.insert(key.clone()) {
                    let name = info
                        .worktree_root
                        .file_name()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_else(|| path_str.clone());
                    let rel = canon
                        .strip_prefix(&root_canon)
                        .unwrap_or_else(|_| dir.strip_prefix(root).unwrap_or(Path::new("")));
                    let rel_path = rel.to_string_lossy().to_string();
                    let rel_parts: Vec<String> = rel
                        .components()
                        .filter_map(|c| match c {
                            std::path::Component::Normal(os) => Some(os.to_string_lossy().to_string()),
                            _ => None,
                        })
                        .collect();
                    let parent_folder = if rel_parts.len() >= 2 {
                        rel_parts[0].clone()
                    } else {
                        String::new()
                    };
                    let already_added = existing_keys.contains(&path_str) || existing_keys.contains(&key);
                    found.push(DiscoveredRepo {
                        name,
                        path: path_str,
                        rel_path,
                        parent_folder,
                        already_added,
                        is_worktree: info.is_worktree,
                    });
                }
                // Do not recurse inside a discovered git repository
                continue;
            }
        }

        if depth >= max_depth {
            continue;
        }

        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };

        let mut children: Vec<PathBuf> = Vec::new();
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_dir() {
                continue;
            }
            let fname = entry.file_name();
            let Some(name_str) = fname.to_str() else {
                continue;
            };
            if name_str.starts_with('.') || SKIP_SCAN_DIRS.contains(&name_str) {
                continue;
            }
            children.push(entry.path());
        }
        // Reverse sort so pop() visits alphabetically
        children.sort();
        children.reverse();
        for child in children {
            stack.push((child, depth + 1));
        }
    }

    found.sort_by(|a, b| {
        a.already_added
            .cmp(&b.already_added)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });

    Ok(found)
}

#[tauri::command]
pub async fn scan_git_repositories(
    state: State<'_, AppState>,
    root_path: String,
    max_depth: Option<u8>,
) -> AppResult<Vec<DiscoveredRepo>> {
    let trimmed = root_path.trim().to_string();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Root directory path cannot be empty".into()));
    }
    let depth = usize::from(max_depth.unwrap_or(3).clamp(1, 6));
    let existing_keys: HashSet<String> = {
        let cfg = state.config.read().unwrap();
        let mut set = HashSet::with_capacity(cfg.repos.len() * 2);
        for r in &cfg.repos {
            set.insert(r.path.clone());
            set.insert(normalize_path_key(Path::new(&r.path)));
        }
        set
    };

    tokio::task::spawn_blocking(move || {
        scan_git_repositories_sync(Path::new(&trimmed), depth, &existing_keys)
    })
    .await
    .map_err(|e| AppError::Repo(format!("Scan task failed: {e}")))?
}

#[tauri::command]
pub fn import_repositories(
    state: State<'_, AppState>,
    items: Vec<ImportRepoItem>,
    new_groups: Option<Vec<RepoGroup>>,
) -> AppResult<WorkspaceConfig> {
    let snapshot = {
        let mut cfg = state.config.write().unwrap();

        if let Some(groups_to_add) = new_groups {
            for g in groups_to_add {
                let trimmed_name = g.name.trim();
                if !trimmed_name.is_empty() && !cfg.groups.iter().any(|ex| ex.id == g.id) {
                    cfg.groups.push(RepoGroup {
                        id: g.id,
                        name: trimmed_name.to_string(),
                        collapsed: g.collapsed,
                        color: g.color,
                    });
                }
            }
        }

        let valid_group_ids: HashSet<String> = cfg.groups.iter().map(|g| g.id.clone()).collect();
        let mut existing_keys: HashSet<String> = HashSet::with_capacity(cfg.repos.len() * 2);
        for r in &cfg.repos {
            existing_keys.insert(r.path.clone());
            existing_keys.insert(normalize_path_key(Path::new(&r.path)));
        }

        let now = now_unix_secs();
        for item in items {
            let Ok(dirs) = inspect_repo_dirs(Path::new(&item.path)) else {
                continue;
            };
            let root_str = dirs.worktree_root.to_string_lossy().to_string();
            let key = normalize_path_key(&dirs.worktree_root);
            if existing_keys.contains(&root_str) || existing_keys.contains(&key) {
                continue;
            }
            let common_str = dirs.common_dir.to_string_lossy().to_string();
            let name = dirs
                .worktree_root
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| root_str.clone());
            let group_id = item
                .group_id
                .filter(|gid| valid_group_ids.contains(gid));

            cfg.repos.push(RepoEntry {
                id: next_unique_id("repo"),
                name,
                path: root_str.clone(),
                common_dir: common_str,
                group_id,
                favorite: false,
                last_opened_at: now,
            });
            existing_keys.insert(root_str);
            existing_keys.insert(key);
        }

        cfg.clone()
    };

    state.save_config()?;
    Ok(snapshot)
}

pub async fn probe_single_repo_summary(runner: &GitRunner, path_str: &str) -> RepoSummary {
    let p = Path::new(path_str);
    if !p.is_dir() {
        return RepoSummary {
            path: path_str.to_string(),
            exists: false,
            valid_repo: false,
            branch: None,
            detached: false,
            head_short: None,
            dirty_count: 0,
            conflict_count: 0,
            ahead: 0,
            behind: 0,
        };
    }

    let fut = runner.run(RunOptions {
        cwd: Some(p),
        args: vec![
            "status".into(),
            "--porcelain=v2".into(),
            "-z".into(),
            "--branch".into(),
            "--untracked-files=normal".into(),
        ],
        non_interactive: true,
        ..Default::default()
    });

    match tokio::time::timeout(Duration::from_secs(5), fut).await {
        Ok(Ok(out)) => {
            let st = parse_status_v2_z(&out.stdout);
            let mut dirty_paths: HashSet<&str> = HashSet::new();
            for e in &st.staged {
                dirty_paths.insert(&e.path);
            }
            for e in &st.unstaged {
                dirty_paths.insert(&e.path);
            }
            for e in &st.untracked {
                dirty_paths.insert(&e.path);
            }
            let head_short = st
                .head_oid
                .as_deref()
                .map(|oid| oid.chars().take(7).collect::<String>());
            RepoSummary {
                path: path_str.to_string(),
                exists: true,
                valid_repo: true,
                branch: st.branch,
                detached: st.detached,
                head_short,
                dirty_count: dirty_paths.len(),
                conflict_count: st.conflicted.len(),
                ahead: st.ahead,
                behind: st.behind,
            }
        }
        _ => RepoSummary {
            path: path_str.to_string(),
            exists: true,
            valid_repo: false,
            branch: None,
            detached: false,
            head_short: None,
            dirty_count: 0,
            conflict_count: 0,
            ahead: 0,
            behind: 0,
        },
    }
}

#[tauri::command]
pub async fn get_repos_summary(
    state: State<'_, AppState>,
    paths: Option<Vec<String>>,
) -> AppResult<Vec<RepoSummary>> {
    let target_paths = match paths {
        Some(list) => list,
        None => {
            let cfg = state.config.read().unwrap();
            cfg.repos.iter().map(|r| r.path.clone()).collect()
        }
    };
    if target_paths.is_empty() {
        return Ok(Vec::new());
    }

    let quiet_runner = state.runner()?.without_log();
    let sem = Arc::new(Semaphore::new(6));
    let mut join_set = JoinSet::new();

    for path in target_paths {
        let runner = quiet_runner.clone();
        let permit_sem = sem.clone();
        join_set.spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok();
            probe_single_repo_summary(&runner, &path).await
        });
    }

    let mut results = Vec::new();
    while let Some(res) = join_set.join_next().await {
        if let Ok(summary) = res {
            results.push(summary);
        }
    }
    Ok(results)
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
    use super::{
        apply_reorder_repositories, apply_save_groups, build_clone_args, encode_base64,
        is_safe_filename, probe_single_repo_summary, scan_git_repositories_sync, RepoOrderUpdate,
    };
    use crate::config::store::{next_unique_id, RepoEntry, RepoGroup, WorkspaceConfig};
    use crate::git::env::discover_git;
    use crate::git::runner::GitRunner;
    use std::collections::HashSet;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(prefix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("gitman-ws-{prefix}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn unique_ids_never_collide() {
        let mut seen = HashSet::new();
        for _ in 0..200 {
            let id = next_unique_id("repo");
            assert!(seen.insert(id));
        }
    }

    #[test]
    fn save_groups_clears_orphaned_repo_group_ids() {
        let mut cfg = WorkspaceConfig::default();
        cfg.groups.push(RepoGroup {
            id: "g1".into(),
            name: "Work".into(),
            collapsed: false,
            color: Some("sky".into()),
        });
        cfg.groups.push(RepoGroup {
            id: "g2".into(),
            name: "OSS".into(),
            collapsed: false,
            color: None,
        });
        cfg.repos.push(RepoEntry {
            id: "r1".into(),
            name: "a".into(),
            path: "/tmp/a".into(),
            common_dir: "/tmp/a/.git".into(),
            group_id: Some("g1".into()),
            favorite: true,
            last_opened_at: 1,
        });
        cfg.repos.push(RepoEntry {
            id: "r2".into(),
            name: "b".into(),
            path: "/tmp/b".into(),
            common_dir: "/tmp/b/.git".into(),
            group_id: Some("g2".into()),
            favorite: false,
            last_opened_at: 2,
        });

        apply_save_groups(
            &mut cfg,
            vec![RepoGroup {
                id: "g1".into(),
                name: "Work".into(),
                collapsed: true,
                color: Some("emerald".into()),
            }],
        );

        assert_eq!(cfg.groups.len(), 1);
        assert_eq!(cfg.repos[0].group_id.as_deref(), Some("g1"));
        assert_eq!(cfg.repos[1].group_id, None);
    }

    #[test]
    fn reorder_repositories_updates_order_and_groups_safely() {
        let mut cfg = WorkspaceConfig::default();
        cfg.groups.push(RepoGroup {
            id: "g1".into(),
            name: "Work".into(),
            collapsed: false,
            color: None,
        });
        for (id, name, path) in [("r1", "a", "/tmp/a"), ("r2", "b", "/tmp/b"), ("r3", "c", "/tmp/c")]
        {
            cfg.repos.push(RepoEntry {
                id: id.into(),
                name: name.into(),
                path: path.into(),
                common_dir: format!("{path}/.git"),
                group_id: None,
                favorite: false,
                last_opened_at: 0,
            });
        }

        apply_reorder_repositories(
            &mut cfg,
            vec![
                RepoOrderUpdate {
                    path: "/tmp/b".into(),
                    group_id: Some("g1".into()),
                },
                RepoOrderUpdate {
                    path: "/tmp/a".into(),
                    group_id: Some("invalid-group".into()),
                },
            ],
        );

        let paths: Vec<&str> = cfg.repos.iter().map(|r| r.path.as_str()).collect();
        assert_eq!(paths, vec!["/tmp/b", "/tmp/a", "/tmp/c"]);
        assert_eq!(cfg.repos[0].group_id.as_deref(), Some("g1"));
        assert_eq!(cfg.repos[1].group_id, None);
    }

    #[tokio::test]
    async fn scan_and_probe_summary_work_on_real_repos() {
        let env = discover_git(None).expect("system git required");
        let runner = GitRunner::new(&env);

        let root = temp_dir("scan");
        let repo_a = root.join("work").join("app-a");
        let repo_b = root.join("personal").join("tool-b");
        let ignored_repo = root.join("node_modules").join("fake-pkg");
        let nested_in_a = repo_a.join("nested-fixture");
        let non_repo = root.join("plain-dir");

        for p in [&repo_a, &repo_b, &ignored_repo, &nested_in_a, &non_repo] {
            fs::create_dir_all(p).unwrap();
        }
        for r in [&repo_a, &repo_b, &ignored_repo, &nested_in_a] {
            runner
                .run_args(r, vec!["init".into(), "-b".into(), "main".into()])
                .await
                .unwrap();
        }

        // Make repo_a dirty with an untracked file
        fs::write(repo_a.join("hello.txt"), "world\n").unwrap();

        let existing = HashSet::from([fs::canonicalize(&repo_b)
            .unwrap()
            .to_string_lossy()
            .to_string()]);
        let discovered = scan_git_repositories_sync(&root, 3, &existing).unwrap();

        // Should find app-a and tool-b, skip node_modules and nested-fixture inside app-a
        assert_eq!(discovered.len(), 2);
        let a = discovered.iter().find(|d| d.name == "app-a").unwrap();
        let b = discovered.iter().find(|d| d.name == "tool-b").unwrap();
        assert_eq!(a.parent_folder, "work");
        assert!(!a.already_added);
        assert_eq!(b.parent_folder, "personal");
        assert!(b.already_added);

        // Probe summaries: dirty repo (hello.txt + nested-fixture/), clean repo, non-repo dir, missing path
        let sum_a = probe_single_repo_summary(&runner, repo_a.to_str().unwrap()).await;
        assert!(sum_a.exists && sum_a.valid_repo);
        assert_eq!(sum_a.branch.as_deref(), Some("main"));
        assert_eq!(sum_a.dirty_count, 2);

        let sum_b = probe_single_repo_summary(&runner, repo_b.to_str().unwrap()).await;
        assert!(sum_b.exists && sum_b.valid_repo);
        assert_eq!(sum_b.dirty_count, 0);

        let sum_non = probe_single_repo_summary(&runner, non_repo.to_str().unwrap()).await;
        assert!(sum_non.exists && !sum_non.valid_repo);

        let missing = root.join("does-not-exist");
        let sum_missing = probe_single_repo_summary(&runner, missing.to_str().unwrap()).await;
        assert!(!sum_missing.exists && !sum_missing.valid_repo);

        let _ = fs::remove_dir_all(&root);
    }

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

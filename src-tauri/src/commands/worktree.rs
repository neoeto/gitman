use crate::error::AppResult;
use crate::git::gix_reader::inspect_repo_dirs;
use crate::git::ops_worktree;
use crate::git::parse::WorktreeInfo;
use crate::state::AppState;
use std::path::Path;
use tauri::State;

#[tauri::command]
pub async fn list_worktrees(
    state: State<'_, AppState>,
    repo_path: String,
) -> AppResult<Vec<WorktreeInfo>> {
    let runner = state.runner()?;
    ops_worktree::list_worktrees(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn add_worktree(
    state: State<'_, AppState>,
    repo_path: String,
    target_path: String,
    branch: Option<String>,
    new_branch: Option<String>,
    start_point: Option<String>,
    detach: bool,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_worktree::add_worktree(
        &runner,
        Path::new(&repo_path),
        &target_path,
        branch.as_deref(),
        new_branch.as_deref(),
        start_point.as_deref(),
        detach,
    )
    .await
}

#[tauri::command]
pub async fn remove_worktree(
    state: State<'_, AppState>,
    repo_path: String,
    target_path: String,
    force: bool,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_worktree::remove_worktree(&runner, Path::new(&repo_path), &target_path, force).await
}

#[tauri::command]
pub async fn lock_worktree(
    state: State<'_, AppState>,
    repo_path: String,
    target_path: String,
    reason: Option<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_worktree::lock_worktree(&runner, Path::new(&repo_path), &target_path, reason.as_deref())
        .await
}

#[tauri::command]
pub async fn unlock_worktree(
    state: State<'_, AppState>,
    repo_path: String,
    target_path: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_worktree::unlock_worktree(&runner, Path::new(&repo_path), &target_path).await
}

#[tauri::command]
pub async fn move_worktree(
    state: State<'_, AppState>,
    repo_path: String,
    old_path: String,
    new_path: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_worktree::move_worktree(&runner, Path::new(&repo_path), &old_path, &new_path).await
}

#[tauri::command]
pub async fn prune_worktrees(state: State<'_, AppState>, repo_path: String) -> AppResult<String> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_worktree::prune_worktrees(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn repair_worktrees(
    state: State<'_, AppState>,
    repo_path: String,
    paths: Vec<String>,
) -> AppResult<String> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_worktree::repair_worktrees(&runner, Path::new(&repo_path), &paths).await
}

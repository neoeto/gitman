use crate::error::AppResult;
use crate::git::ops_rebase::{
    self, BisectActionResult, BisectState, DropCommitsResult, EditCommitMessageInfo, RebaseStep,
    RewordCommitResult, SquashCommitsResult,
};
use crate::git::parse::ReflogEntry;
use crate::state::AppState;
use std::path::Path;
use tauri::State;

#[tauri::command]
pub async fn get_rebase_commits(
    state: State<'_, AppState>,
    repo_path: String,
    onto_ref: String,
) -> AppResult<Vec<RebaseStep>> {
    let runner = state.runner()?;
    ops_rebase::get_rebase_commits(&runner, Path::new(&repo_path), &onto_ref).await
}

#[tauri::command]
pub async fn execute_interactive_rebase(
    state: State<'_, AppState>,
    repo_path: String,
    onto_ref: String,
    steps: Vec<RebaseStep>,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::execute_interactive_rebase(&runner, Path::new(&repo_path), &onto_ref, &steps).await
}

#[tauri::command]
pub async fn rebase_onto(
    state: State<'_, AppState>,
    repo_path: String,
    upstream: String,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::rebase_onto(&runner, Path::new(&repo_path), &upstream).await
}

#[tauri::command]
pub async fn cherry_pick(
    state: State<'_, AppState>,
    repo_path: String,
    oids: Vec<String>,
    no_commit: bool,
    record_origin: bool,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::cherry_pick(&runner, Path::new(&repo_path), &oids, no_commit, record_origin).await
}

#[tauri::command]
pub async fn revert_commit(
    state: State<'_, AppState>,
    repo_path: String,
    oid: String,
    no_commit: bool,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::revert_commit(&runner, Path::new(&repo_path), &oid, no_commit).await
}

#[tauri::command]
pub async fn reset_to(
    state: State<'_, AppState>,
    repo_path: String,
    target: String,
    mode: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::reset_to(&runner, Path::new(&repo_path), &target, &mode).await
}

#[tauri::command]
pub async fn get_reflog(
    state: State<'_, AppState>,
    repo_path: String,
    target_ref: Option<String>,
    limit: usize,
) -> AppResult<Vec<ReflogEntry>> {
    let runner = state.runner()?;
    ops_rebase::get_reflog(&runner, Path::new(&repo_path), target_ref.as_deref(), limit).await
}

#[tauri::command]
pub async fn inspect_edit_commit_message(
    state: State<'_, AppState>,
    repo_path: String,
    oid: String,
) -> AppResult<EditCommitMessageInfo> {
    let runner = state.runner()?;
    ops_rebase::inspect_edit_commit_message(&runner, Path::new(&repo_path), &oid).await
}

#[tauri::command]
pub async fn reword_commit(
    state: State<'_, AppState>,
    repo_path: String,
    oid: String,
    message: String,
) -> AppResult<RewordCommitResult> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::reword_commit(&runner, Path::new(&repo_path), &oid, &message).await
}

#[tauri::command]
pub async fn squash_commits(
    state: State<'_, AppState>,
    repo_path: String,
    oids: Vec<String>,
    message: String,
) -> AppResult<SquashCommitsResult> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::squash_commits(&runner, Path::new(&repo_path), &oids, &message).await
}

#[tauri::command]
pub async fn drop_commits(
    state: State<'_, AppState>,
    repo_path: String,
    oids: Vec<String>,
) -> AppResult<DropCommitsResult> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::drop_commits(&runner, Path::new(&repo_path), &oids).await
}

#[tauri::command]
pub async fn export_patch(
    state: State<'_, AppState>,
    repo_path: String,
    oids: Vec<String>,
    output_path: String,
) -> AppResult<usize> {
    let runner = state.runner()?;
    ops_rebase::export_patch(&runner, Path::new(&repo_path), &oids, Path::new(&output_path)).await
}

#[tauri::command]
pub async fn apply_patch(
    state: State<'_, AppState>,
    repo_path: String,
    patch_path: String,
    as_commits: bool,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::apply_patch(&runner, Path::new(&repo_path), Path::new(&patch_path), as_commits)
        .await
}

#[tauri::command]
pub async fn get_bisect_state(
    state: State<'_, AppState>,
    repo_path: String,
) -> AppResult<BisectState> {
    let runner = state.runner()?;
    ops_rebase::get_bisect_state(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn bisect_action(
    state: State<'_, AppState>,
    repo_path: String,
    action: String,
    rev: Option<String>,
) -> AppResult<BisectActionResult> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_rebase::bisect_action(&runner, Path::new(&repo_path), &action, rev.as_deref()).await
}

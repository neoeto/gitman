use crate::error::AppResult;
use crate::git::ops_conflict::{self, ConflictContent, OperationState};
use crate::state::AppState;
use std::path::Path;
use tauri::State;

#[tauri::command]
pub fn get_operation_state(repo_path: String) -> OperationState {
    ops_conflict::detect_operation_state(Path::new(&repo_path))
}

#[tauri::command]
pub async fn get_conflict_content(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
) -> AppResult<ConflictContent> {
    let runner = state.runner()?;
    ops_conflict::get_conflict_content(&runner, Path::new(&repo_path), &file_path).await
}

#[tauri::command]
pub async fn resolve_conflict(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
    content: Option<String>,
    delete_file: bool,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_conflict::resolve_conflict(
        &runner,
        Path::new(&repo_path),
        &file_path,
        content.as_deref(),
        delete_file,
    )
    .await
}

#[tauri::command]
pub async fn run_operation_action(
    state: State<'_, AppState>,
    repo_path: String,
    kind: String,
    action: String,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_conflict::run_operation_action(&runner, Path::new(&repo_path), &kind, &action).await
}

#[tauri::command]
pub async fn open_external_mergetool(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    ops_conflict::open_external_mergetool(&runner, Path::new(&repo_path), &file_path).await
}

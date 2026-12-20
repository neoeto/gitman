use crate::error::AppResult;
use crate::git::ops_status::{
    self, DiffContextResponse, DiffContextSource, LineRangeRequest, RecentCommitMessage,
};
use crate::git::parse::{ParsedDiff, RepoStatus};
use crate::state::AppState;
use std::path::Path;
use tauri::State;

#[tauri::command]
pub async fn get_status(state: State<'_, AppState>, repo_path: String) -> AppResult<RepoStatus> {
    let runner = state.runner()?;
    ops_status::get_status(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn stage_files(
    state: State<'_, AppState>,
    repo_path: String,
    paths: Vec<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    ops_status::stage_files(&runner, Path::new(&repo_path), &paths).await
}

#[tauri::command]
pub async fn stage_all(state: State<'_, AppState>, repo_path: String) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    ops_status::stage_all(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn unstage_files(
    state: State<'_, AppState>,
    repo_path: String,
    paths: Vec<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    ops_status::unstage_files(&runner, Path::new(&repo_path), &paths).await
}

#[tauri::command]
pub async fn unstage_all(state: State<'_, AppState>, repo_path: String) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    ops_status::unstage_all(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn discard_files(
    state: State<'_, AppState>,
    repo_path: String,
    tracked_paths: Vec<String>,
    untracked_paths: Vec<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    ops_status::discard_files(&runner, Path::new(&repo_path), &tracked_paths, &untracked_paths).await
}

#[tauri::command]
pub async fn get_file_diff(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
    staged: bool,
    untracked: bool,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<ParsedDiff> {
    let runner = state.runner()?;
    ops_status::get_file_diff(
        &runner,
        Path::new(&repo_path),
        &file_path,
        staged,
        untracked,
        ignore_whitespace,
        context_lines,
    )
    .await
}

#[tauri::command]
pub async fn get_commit_file_diff(
    state: State<'_, AppState>,
    repo_path: String,
    oid: String,
    file_path: String,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<ParsedDiff> {
    let runner = state.runner()?;
    ops_status::get_commit_file_diff(
        &runner,
        Path::new(&repo_path),
        &oid,
        &file_path,
        ignore_whitespace,
        context_lines,
    )
    .await
}

#[tauri::command]
pub async fn get_diff_context_lines(
    state: State<'_, AppState>,
    repo_path: String,
    source: DiffContextSource,
    ranges: Vec<LineRangeRequest>,
) -> AppResult<DiffContextResponse> {
    let runner = state.runner()?;
    ops_status::get_diff_context_lines(&runner, Path::new(&repo_path), &source, &ranges).await
}

#[tauri::command]
pub async fn apply_hunk_or_lines(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
    staged: bool,
    hunk_index: usize,
    selected_line_indices: Vec<usize>,
    action: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    ops_status::apply_hunk_or_lines(
        &runner,
        Path::new(&repo_path),
        &file_path,
        staged,
        hunk_index,
        &selected_line_indices,
        &action,
    )
    .await
}

#[tauri::command]
pub async fn commit_changes(
    state: State<'_, AppState>,
    repo_path: String,
    message: String,
    amend: bool,
    sign_off: bool,
    no_verify: bool,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    ops_status::commit(&runner, Path::new(&repo_path), &message, amend, sign_off, no_verify).await
}

#[tauri::command]
pub async fn get_last_commit_message(
    state: State<'_, AppState>,
    repo_path: String,
) -> AppResult<String> {
    let runner = state.runner()?;
    ops_status::get_last_commit_message(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn get_recent_commit_messages(
    state: State<'_, AppState>,
    repo_path: String,
    limit: usize,
) -> AppResult<Vec<RecentCommitMessage>> {
    let runner = state.runner()?;
    ops_status::get_recent_commit_messages(&runner, Path::new(&repo_path), limit).await
}

#[tauri::command]
pub async fn get_commit_template(
    state: State<'_, AppState>,
    repo_path: String,
) -> AppResult<Option<String>> {
    let runner = state.runner()?;
    ops_status::get_commit_template(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn add_to_gitignore(
    state: State<'_, AppState>,
    repo_path: String,
    pattern: String,
) -> AppResult<bool> {
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    ops_status::add_to_gitignore(Path::new(&repo_path), &pattern)
}

#[tauri::command]
pub async fn reveal_in_file_manager(
    repo_path: String,
    relative_path: Option<String>,
) -> AppResult<()> {
    ops_status::reveal_in_file_manager(Path::new(&repo_path), relative_path.as_deref())
}

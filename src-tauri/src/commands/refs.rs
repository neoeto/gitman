use crate::error::AppResult;
use crate::git::auth::GitAuthInput;
use crate::git::gix_reader::inspect_repo_dirs;
use crate::git::ops_refs::{self, RemoteInfo, StashFileChange};
use crate::git::parse::{ParsedDiff, RefItem, StashItem};
use crate::state::AppState;
use std::path::Path;
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[tauri::command]
pub async fn list_refs(state: State<'_, AppState>, repo_path: String) -> AppResult<Vec<RefItem>> {
    let runner = state.runner()?;
    ops_refs::list_refs(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn list_remotes(
    state: State<'_, AppState>,
    repo_path: String,
) -> AppResult<Vec<RemoteInfo>> {
    let runner = state.runner()?;
    ops_refs::list_remotes(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn add_remote(
    state: State<'_, AppState>,
    repo_path: String,
    name: String,
    url: String,
    push_url: Option<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::add_remote(&runner, Path::new(&repo_path), &name, &url, push_url.as_deref()).await
}

#[tauri::command]
pub async fn set_remote_url(
    state: State<'_, AppState>,
    repo_path: String,
    name: String,
    url: String,
    push_url: Option<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::set_remote_url(
        &runner,
        Path::new(&repo_path),
        &name,
        &url,
        push_url.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn rename_remote(
    state: State<'_, AppState>,
    repo_path: String,
    old_name: String,
    new_name: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::rename_remote(&runner, Path::new(&repo_path), &old_name, &new_name).await
}

#[tauri::command]
pub async fn remove_remote(
    state: State<'_, AppState>,
    repo_path: String,
    name: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::remove_remote(&runner, Path::new(&repo_path), &name).await
}

#[tauri::command]
pub async fn create_branch(
    state: State<'_, AppState>,
    repo_path: String,
    name: String,
    start_point: Option<String>,
    checkout: bool,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_refs::create_branch(&runner, Path::new(&repo_path), &name, start_point.as_deref(), checkout)
        .await
}

#[tauri::command]
pub async fn checkout_branch(
    state: State<'_, AppState>,
    repo_path: String,
    target: String,
    is_remote: bool,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_refs::checkout_branch(&runner, Path::new(&repo_path), &target, is_remote).await
}

#[tauri::command]
pub async fn rename_branch(
    state: State<'_, AppState>,
    repo_path: String,
    old_name: String,
    new_name: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::rename_branch(&runner, Path::new(&repo_path), &old_name, &new_name).await
}

#[tauri::command]
pub async fn delete_branch(
    state: State<'_, AppState>,
    repo_path: String,
    name: String,
    force: bool,
    is_remote: bool,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::delete_branch(&runner, Path::new(&repo_path), &name, force, is_remote).await
}

#[tauri::command]
pub async fn merge_branch(
    state: State<'_, AppState>,
    repo_path: String,
    source: String,
    no_ff: bool,
    ff_only: bool,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_refs::merge_branch(&runner, Path::new(&repo_path), &source, no_ff, ff_only).await
}

#[tauri::command]
pub async fn create_tag(
    state: State<'_, AppState>,
    repo_path: String,
    name: String,
    target: Option<String>,
    message: Option<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::create_tag(
        &runner,
        Path::new(&repo_path),
        &name,
        target.as_deref(),
        message.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn delete_tag(
    state: State<'_, AppState>,
    repo_path: String,
    name: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::delete_tag(&runner, Path::new(&repo_path), &name).await
}

#[tauri::command]
pub async fn push_tag(
    state: State<'_, AppState>,
    repo_path: String,
    remote: String,
    name: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    ops_refs::push_tag(&runner, Path::new(&repo_path), &remote, &name).await
}

#[tauri::command]
pub async fn fetch_remote(
    state: State<'_, AppState>,
    job_id: String,
    repo_path: String,
    remote: Option<String>,
    prune: bool,
    auth: Option<GitAuthInput>,
    on_progress: Channel<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;

    let token = CancellationToken::new();
    state.active_jobs.insert(job_id.clone(), token.clone());
    let res = ops_refs::fetch_stream(
        &runner,
        Path::new(&repo_path),
        remote.as_deref(),
        prune,
        auth.as_ref(),
        Some(token),
        |line| {
            let _ = on_progress.send(line);
        },
    )
    .await;
    state.active_jobs.remove(&job_id);
    res
}

#[tauri::command]
pub async fn pull_branch(
    state: State<'_, AppState>,
    job_id: String,
    repo_path: String,
    strategy: String,
    auth: Option<GitAuthInput>,
    on_progress: Channel<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;

    let token = CancellationToken::new();
    state.active_jobs.insert(job_id.clone(), token.clone());
    let res = ops_refs::pull_stream(
        &runner,
        Path::new(&repo_path),
        &strategy,
        auth.as_ref(),
        Some(token),
        |line| {
            let _ = on_progress.send(line);
        },
    )
    .await;
    state.active_jobs.remove(&job_id);
    res
}

#[tauri::command]
pub async fn push_branch(
    state: State<'_, AppState>,
    job_id: String,
    repo_path: String,
    remote: Option<String>,
    branch: Option<String>,
    force_with_lease: bool,
    set_upstream: bool,
    tags: bool,
    auth: Option<GitAuthInput>,
    on_progress: Channel<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let token = CancellationToken::new();
    state.active_jobs.insert(job_id.clone(), token.clone());
    let res = ops_refs::push_stream(
        &runner,
        Path::new(&repo_path),
        remote.as_deref(),
        branch.as_deref(),
        force_with_lease,
        set_upstream,
        tags,
        auth.as_ref(),
        Some(token),
        |line| {
            let _ = on_progress.send(line);
        },
    )
    .await;
    state.active_jobs.remove(&job_id);
    res
}

#[tauri::command]
pub async fn list_stashes(
    state: State<'_, AppState>,
    repo_path: String,
) -> AppResult<Vec<StashItem>> {
    let runner = state.runner()?;
    ops_refs::list_stashes(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn save_stash(
    state: State<'_, AppState>,
    repo_path: String,
    message: Option<String>,
    include_untracked: bool,
    keep_index: bool,
    paths: Option<Vec<String>>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_refs::save_stash(
        &runner,
        Path::new(&repo_path),
        message.as_deref(),
        include_untracked,
        keep_index,
        paths.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn apply_stash(
    state: State<'_, AppState>,
    repo_path: String,
    ref_name: String,
    pop: bool,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_refs::apply_stash(&runner, Path::new(&repo_path), &ref_name, pop).await
}

#[tauri::command]
pub async fn drop_stash(
    state: State<'_, AppState>,
    repo_path: String,
    ref_name: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let dirs = inspect_repo_dirs(Path::new(&repo_path))?;
    let lock = state.locks.common_lock(&dirs.common_dir);
    let _g = lock.lock().await;
    ops_refs::drop_stash(&runner, Path::new(&repo_path), &ref_name).await
}

#[tauri::command]
pub async fn stash_to_branch(
    state: State<'_, AppState>,
    repo_path: String,
    branch_name: String,
    ref_name: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_refs::stash_to_branch(&runner, Path::new(&repo_path), &branch_name, &ref_name).await
}

#[tauri::command]
pub async fn show_stash_diff(
    state: State<'_, AppState>,
    repo_path: String,
    ref_name: String,
) -> AppResult<ParsedDiff> {
    let runner = state.runner()?;
    ops_refs::show_stash_diff(&runner, Path::new(&repo_path), &ref_name).await
}

#[tauri::command]
pub async fn get_stash_files(
    state: State<'_, AppState>,
    repo_path: String,
    ref_name: String,
) -> AppResult<Vec<StashFileChange>> {
    let runner = state.runner()?;
    ops_refs::get_stash_files(&runner, Path::new(&repo_path), &ref_name).await
}

#[tauri::command]
pub async fn get_stash_file_diff(
    state: State<'_, AppState>,
    repo_path: String,
    ref_name: String,
    file_path: String,
    is_untracked: bool,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<ParsedDiff> {
    let runner = state.runner()?;
    ops_refs::get_stash_file_diff(
        &runner,
        Path::new(&repo_path),
        &ref_name,
        &file_path,
        is_untracked,
        ignore_whitespace,
        context_lines,
    )
    .await
}

use crate::error::AppResult;
use crate::git::ops_submodule::{self, SubmoduleInfo};
use crate::state::AppState;
use std::path::Path;
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[tauri::command]
pub async fn list_submodules(
    state: State<'_, AppState>,
    repo_path: String,
) -> AppResult<Vec<SubmoduleInfo>> {
    let runner = state.runner()?;
    ops_submodule::list_submodules(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn update_submodules(
    state: State<'_, AppState>,
    job_id: String,
    repo_path: String,
    path: Option<String>,
    init: bool,
    recursive: bool,
    remote: bool,
    on_progress: Channel<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;

    let token = CancellationToken::new();
    state.active_jobs.insert(job_id.clone(), token.clone());
    let res = ops_submodule::update_submodules_stream(
        &runner,
        Path::new(&repo_path),
        path.as_deref(),
        init,
        recursive,
        remote,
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
pub async fn sync_submodules(
    state: State<'_, AppState>,
    repo_path: String,
    path: Option<String>,
    recursive: bool,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_submodule::sync_submodules(&runner, Path::new(&repo_path), path.as_deref(), recursive).await
}

#[tauri::command]
pub async fn deinit_submodule(
    state: State<'_, AppState>,
    repo_path: String,
    path: String,
    force: bool,
) -> AppResult<String> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;
    ops_submodule::deinit_submodule(&runner, Path::new(&repo_path), &path, force).await
}

#[tauri::command]
pub async fn add_submodule(
    state: State<'_, AppState>,
    job_id: String,
    repo_path: String,
    url: String,
    path: Option<String>,
    branch: Option<String>,
    on_progress: Channel<String>,
) -> AppResult<()> {
    let runner = state.runner()?;
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _g = lock.lock().await;

    let token = CancellationToken::new();
    state.active_jobs.insert(job_id.clone(), token.clone());
    let res = ops_submodule::add_submodule_stream(
        &runner,
        Path::new(&repo_path),
        &url,
        path.as_deref(),
        branch.as_deref(),
        Some(token),
        |line| {
            let _ = on_progress.send(line);
        },
    )
    .await;
    state.active_jobs.remove(&job_id);
    res
}

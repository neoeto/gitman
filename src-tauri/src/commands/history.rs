use crate::error::AppResult;
use crate::git::gix_reader::{
    compare_commits as compare_commits_impl, get_commit_detail,
    get_compare_file_diff as get_compare_file_diff_impl,
    get_file_branch_diff as get_file_branch_diff_impl, get_file_blame,
    get_file_history as get_file_history_impl, list_repo_files as list_repo_files_impl,
    load_history_page, read_working_file as read_working_file_impl,
    write_working_file as write_working_file_impl, BlameLine, CommitComparison, CommitDetail,
    FileBranchDiffResult, FileHistoryPage, HistoryPage, HistoryQuery, RepoFileEntry,
    WorkingFileContent,
};
use crate::git::ops_worktree::list_worktrees;
use crate::git::parse::ParsedDiff;
use crate::state::AppState;
use std::collections::HashMap;
use std::path::Path;
use tauri::State;

#[tauri::command]
pub async fn get_history_page(
    state: State<'_, AppState>,
    repo_path: String,
    query: HistoryQuery,
) -> AppResult<HistoryPage> {
    let runner = state.runner()?;
    let p = Path::new(&repo_path);

    let mut wt_heads = HashMap::new();
    if let Ok(wts) = list_worktrees(&runner, p).await {
        for wt in wts {
            if !wt.is_main {
                let name = Path::new(&wt.path)
                    .file_name()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| "wt".into());
                wt_heads.insert(wt.head_oid, format!("wt:{name}"));
            }
        }
    }

    load_history_page(&runner, p, &query, &wt_heads).await
}

#[tauri::command]
pub async fn get_commit_info(
    state: State<'_, AppState>,
    repo_path: String,
    oid: String,
) -> AppResult<CommitDetail> {
    let runner = state.runner()?;
    get_commit_detail(&runner, Path::new(&repo_path), &oid).await
}

#[tauri::command]
pub async fn compare_commits(
    state: State<'_, AppState>,
    repo_path: String,
    base_rev: String,
    target_rev: String,
    mode: Option<String>,
) -> AppResult<CommitComparison> {
    let runner = state.runner()?;
    compare_commits_impl(
        &runner,
        Path::new(&repo_path),
        &base_rev,
        &target_rev,
        mode.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn get_compare_file_diff(
    state: State<'_, AppState>,
    repo_path: String,
    base_oid: String,
    target_oid: String,
    file_path: String,
    orig_path: Option<String>,
    mode: Option<String>,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<ParsedDiff> {
    let runner = state.runner()?;
    get_compare_file_diff_impl(
        &runner,
        Path::new(&repo_path),
        &base_oid,
        &target_oid,
        &file_path,
        orig_path.as_deref(),
        mode.as_deref(),
        ignore_whitespace,
        context_lines,
    )
    .await
}

#[tauri::command]
pub async fn get_file_branch_diff(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
    branch_rev: String,
    source: String,
    reversed: bool,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<FileBranchDiffResult> {
    let runner = state.runner()?;
    get_file_branch_diff_impl(
        &runner,
        Path::new(&repo_path),
        &file_path,
        &branch_rev,
        &source,
        reversed,
        ignore_whitespace,
        context_lines,
    )
    .await
}

#[tauri::command]
pub async fn get_blame(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
    rev: Option<String>,
) -> AppResult<Vec<BlameLine>> {
    let runner = state.runner()?;
    get_file_blame(&runner, Path::new(&repo_path), &file_path, rev.as_deref()).await
}

#[tauri::command]
pub async fn get_file_history(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
    limit: usize,
    skip: usize,
) -> AppResult<FileHistoryPage> {
    let runner = state.runner()?;
    get_file_history_impl(&runner, Path::new(&repo_path), &file_path, limit, skip).await
}

#[tauri::command]
pub async fn read_file_content(
    repo_path: String,
    file_path: String,
    rev: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<String> {
    if let Some(r) = rev {
        let runner = state.runner()?;
        let out = runner
            .run_args(Path::new(&repo_path), vec!["show".into(), format!("{r}:{file_path}")])
            .await?;
        Ok(out.stdout_str())
    } else {
        let full = Path::new(&repo_path).join(file_path);
        Ok(std::fs::read_to_string(full).unwrap_or_default())
    }
}

#[tauri::command]
pub async fn list_repo_files(
    state: State<'_, AppState>,
    repo_path: String,
) -> AppResult<Vec<RepoFileEntry>> {
    let runner = state.runner()?;
    list_repo_files_impl(&runner, Path::new(&repo_path)).await
}

#[tauri::command]
pub async fn read_working_file(
    repo_path: String,
    file_path: String,
) -> AppResult<WorkingFileContent> {
    read_working_file_impl(Path::new(&repo_path), &file_path)
}

#[tauri::command]
pub async fn write_working_file(
    state: State<'_, AppState>,
    repo_path: String,
    file_path: String,
    content: String,
) -> AppResult<WorkingFileContent> {
    let lock = state.locks.worktree_lock(Path::new(&repo_path));
    let _guard = lock.lock().await;
    write_working_file_impl(Path::new(&repo_path), &file_path, &content)
}

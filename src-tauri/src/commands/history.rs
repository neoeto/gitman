use crate::error::AppResult;
use crate::git::gix_reader::{
    get_commit_detail, get_file_blame, load_history_page, BlameLine, CommitDetail, HistoryPage,
    HistoryQuery,
};
use crate::git::ops_worktree::list_worktrees;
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

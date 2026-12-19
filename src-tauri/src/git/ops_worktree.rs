use crate::error::AppResult;
use crate::git::parse::{parse_status_v2_z, parse_worktree_list_z, WorktreeInfo};
use crate::git::runner::GitRunner;
use std::path::Path;

pub async fn list_worktrees(runner: &GitRunner, repo_path: &Path) -> AppResult<Vec<WorktreeInfo>> {
    let out = runner
        .run_args(
            repo_path,
            vec!["worktree".into(), "list".into(), "--porcelain".into(), "-z".into()],
        )
        .await?;
    let mut items = parse_worktree_list_z(&out.stdout);

    // Enrich existing worktrees with lightweight dirty/conflict counts
    for wt in &mut items {
        if !wt.exists || wt.bare {
            continue;
        }
        let wt_path = Path::new(&wt.path);
        if let Ok(st_out) = runner
            .run_args(
                wt_path,
                vec!["status".into(), "--porcelain=v2".into(), "-z".into(), "--branch".into()],
            )
            .await
        {
            let st = parse_status_v2_z(&st_out.stdout);
            wt.conflict_count = st.conflicted.len();
            wt.dirty_count = st.staged.len() + st.unstaged.len() + st.untracked.len();
        }
    }

    Ok(items)
}

pub async fn add_worktree(
    runner: &GitRunner,
    repo_path: &Path,
    target_path: &str,
    branch: Option<&str>,
    new_branch: Option<&str>,
    start_point: Option<&str>,
    detach: bool,
) -> AppResult<()> {
    let mut args = vec!["worktree".into(), "add".into()];
    if detach {
        args.push("--detach".into());
        args.push(target_path.into());
        if let Some(sp) = start_point.filter(|s| !s.trim().is_empty()) {
            args.push(sp.into());
        }
    } else if let Some(nb) = new_branch.filter(|s| !s.trim().is_empty()) {
        args.push("-b".into());
        args.push(nb.into());
        args.push(target_path.into());
        if let Some(sp) = start_point.filter(|s| !s.trim().is_empty()) {
            args.push(sp.into());
        }
    } else {
        args.push(target_path.into());
        if let Some(b) = branch.filter(|s| !s.trim().is_empty()) {
            args.push(b.into());
        }
    }

    runner.run_args(repo_path, args).await?;
    Ok(())
}

pub async fn remove_worktree(
    runner: &GitRunner,
    repo_path: &Path,
    target_path: &str,
    force: bool,
) -> AppResult<()> {
    let mut args = vec!["worktree".into(), "remove".into()];
    if force {
        args.push("--force".into());
    }
    args.push(target_path.into());
    runner.run_args(repo_path, args).await?;
    Ok(())
}

pub async fn lock_worktree(
    runner: &GitRunner,
    repo_path: &Path,
    target_path: &str,
    reason: Option<&str>,
) -> AppResult<()> {
    let mut args = vec!["worktree".into(), "lock".into()];
    if let Some(r) = reason.filter(|s| !s.trim().is_empty()) {
        args.push("--reason".into());
        args.push(r.into());
    }
    args.push(target_path.into());
    runner.run_args(repo_path, args).await?;
    Ok(())
}

pub async fn unlock_worktree(
    runner: &GitRunner,
    repo_path: &Path,
    target_path: &str,
) -> AppResult<()> {
    runner
        .run_args(repo_path, vec!["worktree".into(), "unlock".into(), target_path.into()])
        .await?;
    Ok(())
}

pub async fn move_worktree(
    runner: &GitRunner,
    repo_path: &Path,
    old_path: &str,
    new_path: &str,
) -> AppResult<()> {
    runner
        .run_args(
            repo_path,
            vec!["worktree".into(), "move".into(), old_path.into(), new_path.into()],
        )
        .await?;
    Ok(())
}

pub async fn prune_worktrees(runner: &GitRunner, repo_path: &Path) -> AppResult<String> {
    let out = runner
        .run_args(repo_path, vec!["worktree".into(), "prune".into(), "-v".into()])
        .await?;
    Ok(format!("{}{}", out.stdout_str(), out.stderr).trim().to_string())
}

pub async fn repair_worktrees(
    runner: &GitRunner,
    repo_path: &Path,
    paths: &[String],
) -> AppResult<String> {
    let mut args = vec!["worktree".into(), "repair".into()];
    args.extend(paths.iter().cloned());
    let out = runner.run_args(repo_path, args).await?;
    Ok(format!("{}{}", out.stdout_str(), out.stderr).trim().to_string())
}

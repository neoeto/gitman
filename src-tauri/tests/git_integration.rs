use gitman_lib::git::env::discover_git;
use gitman_lib::git::gix_reader::{inspect_repo_dirs, load_history_page, HistoryQuery};
use gitman_lib::git::ops_conflict::{detect_operation_state, get_conflict_content, resolve_conflict};
use gitman_lib::git::ops_rebase::{cherry_pick, get_reflog};
use gitman_lib::git::ops_refs::{
    add_remote, checkout_branch, create_branch, list_refs, list_remotes, merge_branch,
    remove_remote, rename_remote, set_remote_url,
};
use gitman_lib::git::ops_status::{commit, get_status, stage_all};
use gitman_lib::git::ops_worktree::{add_worktree, list_worktrees, lock_worktree, prune_worktrees, remove_worktree, unlock_worktree};
use gitman_lib::git::runner::GitRunner;
use gitman_lib::error::AppError;
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_repo_dir(prefix: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("gitman-it-{prefix}-{nanos}"));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn init_repo_with_commit(dir: &std::path::Path) -> GitRunner {
    let env = discover_git(None).expect("system git required for integration tests");
    let runner = GitRunner::new(&env);
    runner.run_args(dir, vec!["init".into(), "-b".into(), "main".into()]).await.unwrap();
    runner.run_args(dir, vec!["config".into(), "user.name".into(), "GitMan Test".into()]).await.unwrap();
    runner.run_args(dir, vec!["config".into(), "user.email".into(), "test@marchingtech.dev".into()]).await.unwrap();
    std::fs::write(dir.join("app.txt"), "line1\nline2\nline3\n").unwrap();
    stage_all(&runner, dir).await.unwrap();
    commit(&runner, dir, "initial commit", false, false, true).await.unwrap();
    runner
}

#[tokio::test]
async fn end_to_end_worktree_conflict_history_and_reflog() {
    let repo = temp_repo_dir("e2e");
    let wt_dir = repo.with_file_name(format!("{}-wt", repo.file_name().unwrap().to_string_lossy()));
    let runner = init_repo_with_commit(&repo).await;

    // 1. Inspect dirs via gix
    let dirs = inspect_repo_dirs(&repo).unwrap();
    assert!(!dirs.is_worktree);

    // 2. Branch + Worktree lifecycle
    create_branch(&runner, &repo, "feat/wt", None, false).await.unwrap();
    add_worktree(&runner, &repo, wt_dir.to_str().unwrap(), Some("feat/wt"), None, None, false).await.unwrap();
    let wts = list_worktrees(&runner, &repo).await.unwrap();
    assert_eq!(wts.len(), 2);

    // 3. Checkout branch already checked out in another worktree returns BranchInUse
    let err = checkout_branch(&runner, &repo, "feat/wt", false).await.unwrap_err();
    assert!(matches!(err, AppError::BranchInUse { branch, .. } if branch == "feat/wt"));

    // 4. Lock / unlock / remove / prune
    lock_worktree(&runner, &repo, wt_dir.to_str().unwrap(), Some("testing lock")).await.unwrap();
    let wts_locked = list_worktrees(&runner, &repo).await.unwrap();
    assert!(wts_locked.iter().any(|w| w.locked && w.lock_reason.as_deref() == Some("testing lock")));
    unlock_worktree(&runner, &repo, wt_dir.to_str().unwrap()).await.unwrap();

    // 5. Commit divergent changes on both branches to trigger a real UU conflict
    std::fs::write(repo.join("app.txt"), "line1\nmain-change\nline3\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "main edit", false, false, true).await.unwrap();

    std::fs::write(wt_dir.join("app.txt"), "line1\nfeat-change\nline3\n").unwrap();
    stage_all(&runner, &wt_dir).await.unwrap();
    commit(&runner, &wt_dir, "feat edit", false, false, true).await.unwrap();

    let merge_msg = merge_branch(&runner, &repo, "feat/wt", false, false).await.unwrap();
    assert!(merge_msg.contains("CONFLICT"));

    let op = detect_operation_state(&repo);
    assert_eq!(op.kind, "merge");

    let st = get_status(&runner, &repo).await.unwrap();
    assert_eq!(st.conflicted.len(), 1);
    assert_eq!(st.conflicted[0].path, "app.txt");

    let cc = get_conflict_content(&runner, &repo, "app.txt").await.unwrap();
    assert!(cc.has_base && cc.has_ours && cc.has_theirs);
    assert!(cc.base.contains("line2"));
    assert!(cc.ours.contains("main-change"));
    assert!(cc.theirs.contains("feat-change"));
    assert_eq!(cc.ours_label, "main");
    assert_eq!(cc.theirs_label, "feat/wt");
    assert_eq!(cc.base_label, "Base");

    resolve_conflict(&runner, &repo, "app.txt", Some("line1\nresolved-both\nline3\n"), false).await.unwrap();
    commit(&runner, &repo, "merge resolved", false, false, true).await.unwrap();

    // 6. History via gix & refs & reflog
    let page = load_history_page(
        &runner,
        &repo,
        &HistoryQuery {
            limit: 50,
            skip: 0,
            scope: Some("all".into()),
            ..Default::default()
        },
        &HashMap::new(),
    )
    .await
    .unwrap();
    assert!(page.rows.len() >= 4);
    assert!(page.rows.iter().any(|r| r.is_merge));

    let all_refs = list_refs(&runner, &repo).await.unwrap();
    assert!(all_refs.iter().any(|r| r.name == "main"));
    assert!(all_refs.iter().any(|r| r.name == "feat/wt"));

    let log = get_reflog(&runner, &repo, None, 20).await.unwrap();
    assert!(!log.is_empty());

    // 7. Cherry-pick test (with empty/noop cleanup)
    let _ = cherry_pick(&runner, &repo, &[], false, false).await.unwrap();

    // Cleanup worktree & temp dirs
    remove_worktree(&runner, &repo, wt_dir.to_str().unwrap(), true).await.unwrap();
    let _ = prune_worktrees(&runner, &repo).await.unwrap();
    let _ = std::fs::remove_dir_all(&repo);
    let _ = std::fs::remove_dir_all(&wt_dir);
}

#[tokio::test]
async fn remote_management_lifecycle() {
    let repo = temp_repo_dir("remotes");
    let runner = init_repo_with_commit(&repo).await;

    assert!(list_remotes(&runner, &repo).await.unwrap().is_empty());

    // Invalid inputs rejected
    assert!(add_remote(&runner, &repo, "", "https://example.com/a.git", None)
        .await
        .is_err());
    assert!(add_remote(&runner, &repo, "-bad", "https://example.com/a.git", None)
        .await
        .is_err());
    assert!(add_remote(&runner, &repo, "bad name", "https://example.com/a.git", None)
        .await
        .is_err());
    assert!(add_remote(&runner, &repo, "origin", "   ", None)
        .await
        .is_err());

    // Add origin & upstream (with custom push url)
    add_remote(&runner, &repo, "upstream", "https://example.com/upstream.git", Some("git@example.com:fork/upstream.git"))
        .await
        .unwrap();
    add_remote(&runner, &repo, "origin", "https://example.com/origin.git", None)
        .await
        .unwrap();

    let list = list_remotes(&runner, &repo).await.unwrap();
    assert_eq!(list.len(), 2);
    // origin is sorted first
    assert_eq!(list[0].name, "origin");
    assert_eq!(list[0].fetch_url, "https://example.com/origin.git");
    assert_eq!(list[0].push_url, "https://example.com/origin.git");
    assert_eq!(list[1].name, "upstream");
    assert_eq!(list[1].fetch_url, "https://example.com/upstream.git");
    assert_eq!(list[1].push_url, "git@example.com:fork/upstream.git");

    // Update URL and clear custom push URL
    set_remote_url(&runner, &repo, "upstream", "https://example.com/upstream-v2.git", None)
        .await
        .unwrap();
    let list = list_remotes(&runner, &repo).await.unwrap();
    let up = list.iter().find(|r| r.name == "upstream").unwrap();
    assert_eq!(up.fetch_url, "https://example.com/upstream-v2.git");
    assert_eq!(up.push_url, "https://example.com/upstream-v2.git");

    // Rename remote
    rename_remote(&runner, &repo, "upstream", "mirror").await.unwrap();
    let list = list_remotes(&runner, &repo).await.unwrap();
    assert!(list.iter().any(|r| r.name == "mirror"));
    assert!(!list.iter().any(|r| r.name == "upstream"));

    // Remove remote
    remove_remote(&runner, &repo, "mirror").await.unwrap();
    let list = list_remotes(&runner, &repo).await.unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].name, "origin");

    let _ = std::fs::remove_dir_all(&repo);
}

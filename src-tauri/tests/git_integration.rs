use gitman_lib::git::env::discover_git;
use gitman_lib::git::gix_reader::{
    compare_commits, get_compare_file_diff, get_file_branch_diff, get_file_history,
    inspect_repo_dirs, list_repo_files, load_history_page, read_working_file, write_working_file,
    HistoryQuery,
};
use gitman_lib::git::ops_conflict::{detect_operation_state, get_conflict_content, resolve_conflict};
use gitman_lib::git::ops_rebase::{
    apply_patch, bisect_action, cherry_pick, drop_commits, export_patch, get_bisect_state,
    get_reflog, inspect_edit_commit_message, reword_commit, squash_commits,
};
use gitman_lib::git::ops_refs::{
    add_remote, checkout_branch, create_branch, get_stash_file_diff, get_stash_files, list_refs,
    list_remotes, merge_branch, remove_remote, rename_remote, save_stash, set_remote_url,
};
use gitman_lib::git::ops_status::{
    commit, get_commit_template, get_diff_context_lines, get_recent_commit_messages, get_status,
    stage_all, DiffContextSource, LineRangeRequest,
};
use gitman_lib::git::ops_submodule::{
    deinit_submodule, list_submodules, sync_submodules, update_submodules_stream,
};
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

    // Add SSH SCP-style remote URL
    add_remote(&runner, &repo, "ssh-origin", "git@github.com:org/repo.git", None)
        .await
        .unwrap();
    let list = list_remotes(&runner, &repo).await.unwrap();
    let ssh_rem = list.iter().find(|r| r.name == "ssh-origin").unwrap();
    assert_eq!(ssh_rem.fetch_url, "git@github.com:org/repo.git");
    assert_eq!(ssh_rem.push_url, "git@github.com:org/repo.git");
    remove_remote(&runner, &repo, "ssh-origin").await.unwrap();

    // Remove remote
    remove_remote(&runner, &repo, "mirror").await.unwrap();
    let list = list_remotes(&runner, &repo).await.unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].name, "origin");

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn compare_arbitrary_commits_and_file_diffs() {
    let repo = temp_repo_dir("compare");
    let runner = init_repo_with_commit(&repo).await;

    // Seed additional files in base commit
    std::fs::write(repo.join("keep.txt"), "alpha\nbeta\ngamma\n").unwrap();
    std::fs::write(repo.join("to_delete.txt"), "bye1\nbye2\n").unwrap();
    std::fs::write(
        repo.join("rename_me.txt"),
        "row1\nrow2\nrow3\nrow4\nrow5\nrow6\n",
    )
    .unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "base snapshot", false, false, true)
        .await
        .unwrap();

    // Capture base commit OID
    let base_oid = runner
        .run_args(&repo, vec!["rev-parse".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str()
        .trim()
        .to_string();

    // Branch off for feat changes
    create_branch(&runner, &repo, "feat/compare", None, true)
        .await
        .unwrap();

    // Modify keep.txt (with whitespace-only change on one line + real change)
    std::fs::write(repo.join("keep.txt"), "alpha\n  beta  \ngamma-updated\ndelta\n").unwrap();
    // Delete to_delete.txt
    std::fs::remove_file(repo.join("to_delete.txt")).unwrap();
    // Rename rename_me.txt -> moved.txt with minor edit
    std::fs::remove_file(repo.join("rename_me.txt")).unwrap();
    std::fs::write(
        repo.join("moved.txt"),
        "row1\nrow2\nrow3-edited\nrow4\nrow5\nrow6\n",
    )
    .unwrap();
    // Add binary file
    std::fs::write(repo.join("blob.bin"), [0u8, 1, 2, 0, 255, 128, 0, 42]).unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "feat changes", false, false, true)
        .await
        .unwrap();

    let feat_oid = runner
        .run_args(&repo, vec!["rev-parse".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str()
        .trim()
        .to_string();

    // Advance main with an independent file to test two-dot vs three-dot divergence
    checkout_branch(&runner, &repo, "main", false)
        .await
        .unwrap();
    std::fs::write(repo.join("main_only.txt"), "only on main\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "main-only commit", false, false, true)
        .await
        .unwrap();

    // 1. Two-dot compare: main vs feat/compare
    let two_dot = compare_commits(&runner, &repo, "main", "feat/compare", Some("two-dot"))
        .await
        .unwrap();
    assert_eq!(two_dot.mode, "two-dot");
    assert_eq!(two_dot.target.oid, feat_oid);
    assert_eq!(two_dot.behind_count, 1);
    assert_eq!(two_dot.ahead_count, 1);
    assert_eq!(two_dot.ahead_commits.len(), 1);
    assert_eq!(two_dot.ahead_commits[0].summary, "feat changes");
    assert_eq!(two_dot.behind_commits.len(), 1);
    assert_eq!(two_dot.behind_commits[0].summary, "main-only commit");
    // In two-dot diff (main -> feat), main_only.txt appears as deleted
    assert!(two_dot
        .files
        .iter()
        .any(|f| f.path == "main_only.txt" && f.status == "D"));
    let renamed = two_dot
        .files
        .iter()
        .find(|f| f.path == "moved.txt")
        .expect("renamed file should be present");
    assert_eq!(renamed.status, "R");
    assert_eq!(renamed.orig_path.as_deref(), Some("rename_me.txt"));
    assert_eq!(renamed.additions, 1);
    assert_eq!(renamed.deletions, 1);

    let bin = two_dot
        .files
        .iter()
        .find(|f| f.path == "blob.bin")
        .expect("binary file should be present");
    assert_eq!(bin.status, "A");
    assert!(bin.is_binary);

    // 2. Three-dot compare: main...feat/compare (merge-base -> feat)
    let three_dot = compare_commits(&runner, &repo, "main", "feat/compare", Some("three-dot"))
        .await
        .unwrap();
    assert_eq!(three_dot.mode, "three-dot");
    // main_only.txt must NOT appear in three-dot diff
    assert!(!three_dot.files.iter().any(|f| f.path == "main_only.txt"));
    assert!(three_dot.files.iter().any(|f| f.path == "moved.txt"));
    assert!(three_dot.files.iter().any(|f| f.path == "keep.txt"));

    // 3. Same commit compared against itself
    let same = compare_commits(&runner, &repo, &base_oid, &base_oid, Some("two-dot"))
        .await
        .unwrap();
    assert!(same.files.is_empty());
    assert_eq!(same.total_additions, 0);
    assert_eq!(same.total_deletions, 0);

    // 4. File diffs (renamed file preserves concise rename diff; ignore whitespace works)
    let rename_diff = get_compare_file_diff(
        &runner,
        &repo,
        &base_oid,
        &feat_oid,
        "moved.txt",
        Some("rename_me.txt"),
        Some("two-dot"),
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(rename_diff.additions, 1);
    assert_eq!(rename_diff.deletions, 1);
    assert!(rename_diff
        .file_header
        .iter()
        .any(|l| l.starts_with("rename from rename_me.txt")));

    let ws_normal = get_compare_file_diff(
        &runner,
        &repo,
        &base_oid,
        &feat_oid,
        "keep.txt",
        None,
        Some("two-dot"),
        false,
        3,
    )
    .await
    .unwrap();
    let ws_ignored = get_compare_file_diff(
        &runner,
        &repo,
        &base_oid,
        &feat_oid,
        "keep.txt",
        None,
        Some("two-dot"),
        true,
        3,
    )
    .await
    .unwrap();
    assert!(ws_normal.additions > ws_ignored.additions);

    // 5. Invalid inputs rejected
    assert!(compare_commits(&runner, &repo, "", "HEAD", None).await.is_err());
    assert!(compare_commits(&runner, &repo, "-bad", "HEAD", None).await.is_err());
    assert!(compare_commits(&runner, &repo, "main..HEAD", "HEAD", None)
        .await
        .is_err());
    assert!(compare_commits(&runner, &repo, "nonexistent-rev-xyz", "HEAD", None)
        .await
        .is_err());
    assert!(compare_commits(&runner, &repo, "HEAD", "HEAD", Some("invalid-mode"))
        .await
        .is_err());

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn reword_head_ancestor_root_and_merge_commits() {
    let repo = temp_repo_dir("reword");
    let runner = init_repo_with_commit(&repo).await;

    let root_oid = runner
        .run_args(&repo, vec!["rev-parse".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str()
        .trim()
        .to_string();

    // Commit 2 on main
    std::fs::write(repo.join("app.txt"), "line1\nmain-v2\nline3\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "second commit\n\ndetailed body line", false, false, true)
        .await
        .unwrap();
    let c2_oid = runner
        .run_args(&repo, vec!["rev-parse".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str()
        .trim()
        .to_string();

    // Side branch off c2 with an independent commit (NOT ancestor of main yet)
    create_branch(&runner, &repo, "side", None, true).await.unwrap();
    std::fs::write(repo.join("side.txt"), "side work\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "side branch commit", false, false, true)
        .await
        .unwrap();
    let side_oid = runner
        .run_args(&repo, vec!["rev-parse".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str()
        .trim()
        .to_string();

    // Back to main, add commit 3
    checkout_branch(&runner, &repo, "main", false).await.unwrap();
    std::fs::write(repo.join("main3.txt"), "main3\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "third commit", false, false, true)
        .await
        .unwrap();

    // Inspect side commit while on main -> not ancestor of HEAD
    let side_info = inspect_edit_commit_message(&runner, &repo, &side_oid)
        .await
        .unwrap();
    assert!(!side_info.can_edit);
    assert_eq!(side_info.reason.as_deref(), Some("not_ancestor_of_head"));
    assert!(reword_commit(&runner, &repo, &side_oid, "should fail")
        .await
        .is_err());

    // Merge side into main cleanly (creates a 2-parent merge commit as HEAD)
    merge_branch(&runner, &repo, "side", true, false).await.unwrap();
    let merge_oid = runner
        .run_args(&repo, vec!["rev-parse".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str()
        .trim()
        .to_string();

    // Leave both staged and unstaged changes in working tree to verify they stay intact
    std::fs::write(repo.join("staged_keep.txt"), "keep staged\n").unwrap();
    runner
        .run_args(&repo, vec!["add".into(), "staged_keep.txt".into()])
        .await
        .unwrap();
    std::fs::write(repo.join("app.txt"), "dirty unstaged\n").unwrap();

    // 1. Reword HEAD (the merge commit itself)
    let head_info = inspect_edit_commit_message(&runner, &repo, &merge_oid)
        .await
        .unwrap();
    assert!(head_info.is_head);
    assert!(head_info.can_edit);
    assert_eq!(head_info.descendant_count, 0);

    let res_head = reword_commit(&runner, &repo, &merge_oid, "merge side into main (edited)\n\nmerge note")
        .await
        .unwrap();
    assert_eq!(res_head.rewritten_count, 1);
    assert_ne!(res_head.new_oid, merge_oid);
    assert_eq!(res_head.new_oid, res_head.new_head_oid);

    // Verify merge commit still has 2 parents
    let merge_parents = runner
        .run_args(&repo, vec!["log".into(), "-1".into(), "--format=%P".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str();
    assert_eq!(merge_parents.split_whitespace().count(), 2);

    // 2. Unchanged message is a no-op
    let noop = reword_commit(
        &runner,
        &repo,
        &res_head.new_oid,
        "merge side into main (edited)\n\nmerge note",
    )
    .await
    .unwrap();
    assert_eq!(noop.rewritten_count, 0);
    assert_eq!(noop.new_oid, res_head.new_oid);

    // 3. Reword an ancestor commit (c2) below a merge commit
    let c2_info = inspect_edit_commit_message(&runner, &repo, &c2_oid)
        .await
        .unwrap();
    assert!(!c2_info.is_head);
    assert!(c2_info.can_edit);
    assert_eq!(c2_info.summary, "second commit");
    assert_eq!(c2_info.body, "detailed body line");
    assert_eq!(c2_info.descendant_count, 3); // side, c3, merge

    let res_c2 = reword_commit(&runner, &repo, &c2_oid, "second commit updated\n\nnew body")
        .await
        .unwrap();
    assert_eq!(res_c2.rewritten_count, 4); // c2 + side + c3 + merge
    let new_c2_msg = runner
        .run_args(
            &repo,
            vec![
                "log".into(),
                "-1".into(),
                "-z".into(),
                "--format=%B".into(),
                res_c2.new_oid.clone(),
            ],
        )
        .await
        .unwrap()
        .stdout_str();
    assert_eq!(
        new_c2_msg.trim_end_matches('\0'),
        "second commit updated\n\nnew body\n"
    );

    // 4. Reword root commit
    let res_root = reword_commit(&runner, &repo, &root_oid, "root commit renamed")
        .await
        .unwrap();
    assert!(res_root.rewritten_count >= 5);
    let root_msg = runner
        .run_args(&repo, vec!["log".into(), "-1".into(), "--format=%s".into(), res_root.new_oid.clone()])
        .await
        .unwrap()
        .stdout_str();
    assert_eq!(root_msg.trim(), "root commit renamed");

    // 5. Verify staged & unstaged working tree files were NOT touched and HEAD is still on main
    let sym = runner
        .run_args(&repo, vec!["symbolic-ref".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str();
    assert_eq!(sym.trim(), "refs/heads/main");

    let st = get_status(&runner, &repo).await.unwrap();
    assert!(st.staged.iter().any(|e| e.path == "staged_keep.txt"));
    assert!(st.unstaged.iter().any(|e| e.path == "app.txt"));

    // 6. Invalid inputs rejected
    assert!(reword_commit(&runner, &repo, "HEAD", "   \n  ").await.is_err());
    assert!(reword_commit(&runner, &repo, "-bad", "valid").await.is_err());

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn squash_drop_and_patch_roundtrip() {
    let repo = temp_repo_dir("squash-drop-patch");
    let runner = init_repo_with_commit(&repo).await;

    let rev = |r: &GitRunner, p: &std::path::Path| {
        let r = r.clone();
        let p = p.to_path_buf();
        async move {
            r.run_args(&p, vec!["rev-parse".into(), "HEAD".into()])
                .await
                .unwrap()
                .stdout_str()
                .trim()
                .to_string()
        }
    };

    let c0 = rev(&runner, &repo).await;

    // Create 4 independent file commits on main
    std::fs::write(repo.join("f1.txt"), "one\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "feat: add f1", false, false, true).await.unwrap();
    let c1 = rev(&runner, &repo).await;

    std::fs::write(repo.join("f2.txt"), "two\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "feat: add f2", false, false, true).await.unwrap();
    let c2 = rev(&runner, &repo).await;

    std::fs::write(repo.join("f3.txt"), "three\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "feat: add f3", false, false, true).await.unwrap();
    let c3 = rev(&runner, &repo).await;

    std::fs::write(repo.join("f4.txt"), "four\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "feat: add f4", false, false, true).await.unwrap();
    let _c4 = rev(&runner, &repo).await;

    // Branch a clean target from c0 for patch testing later
    create_branch(&runner, &repo, "patch-am", Some(&c0), false).await.unwrap();
    create_branch(&runner, &repo, "patch-apply", Some(&c0), false).await.unwrap();

    // 1. Export c1 and c2 as a combined patch file
    let patch_file = repo.with_file_name(format!(
        "{}-series.patch",
        repo.file_name().unwrap().to_string_lossy()
    ));
    let exported = export_patch(&runner, &repo, &[c1.clone(), c2.clone()], &patch_file)
        .await
        .unwrap();
    assert_eq!(exported, 2);
    assert!(patch_file.is_file());

    // 2. Non-contiguous squash rejected (c1 + c3 skipping c2)
    assert!(squash_commits(&runner, &repo, &[c1.clone(), c3.clone()], "bad squash")
        .await
        .is_err());

    // 3. Contiguous squash in the middle (c1 + c2), keeping c3 and c4 above intact
    let sq = squash_commits(
        &runner,
        &repo,
        &[c2.clone(), c1.clone()], // intentionally unordered
        "feat: add f1 and f2\n\nsquashed together",
    )
    .await
    .unwrap();
    assert_eq!(sq.squashed_count, 2);
    assert_eq!(sq.rewritten_count, 3); // squashed + c3' + c4'

    let log_count = runner
        .run_args(&repo, vec!["rev-list".into(), "--count".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str();
    assert_eq!(log_count.trim(), "4"); // c0, sq, c3', c4'
    assert!(repo.join("f1.txt").is_file() && repo.join("f2.txt").is_file());

    // 4. Drop commits: reject when working tree has uncommitted tracked changes
    let commits_list: Vec<String> = runner
        .run_args(&repo, vec!["rev-list".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str()
        .lines()
        .map(|s| s.trim().to_string())
        .collect();
    // commits_list is [c4', c3', sq, c0]
    let c4_new = commits_list[0].clone();
    let c3_new = commits_list[1].clone();
    let sq_oid = commits_list[2].clone();
    let root_oid = commits_list[3].clone();

    std::fs::write(repo.join("app.txt"), "dirty\n").unwrap();
    assert!(drop_commits(&runner, &repo, &[c3_new.clone()]).await.is_err());
    // Restore clean working tree
    runner
        .run_args(&repo, vec!["checkout".into(), "--".into(), "app.txt".into()])
        .await
        .unwrap();

    // Reject dropping root commit
    assert!(drop_commits(&runner, &repo, &[root_oid]).await.is_err());

    // Drop non-contiguous commits: tip (c4') AND sq (keeping c3'!)
    let dropped = drop_commits(&runner, &repo, &[sq_oid, c4_new])
        .await
        .unwrap();
    assert!(!dropped.had_conflict);
    assert_eq!(dropped.dropped_count, 2);
    assert!(!repo.join("f1.txt").exists());
    assert!(!repo.join("f4.txt").exists());
    assert!(repo.join("f3.txt").is_file());

    // 5. Apply patch as commits (git am) on branch patch-am
    checkout_branch(&runner, &repo, "patch-am", false).await.unwrap();
    apply_patch(&runner, &repo, &patch_file, true).await.unwrap();
    assert!(repo.join("f1.txt").is_file());
    assert!(repo.join("f2.txt").is_file());
    let am_count = runner
        .run_args(&repo, vec!["rev-list".into(), "--count".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str();
    assert_eq!(am_count.trim(), "3"); // c0 + 2 patch commits

    // 6. Apply patch to working tree (git apply) on branch patch-apply
    checkout_branch(&runner, &repo, "patch-apply", false).await.unwrap();
    apply_patch(&runner, &repo, &patch_file, false).await.unwrap();
    assert!(repo.join("f1.txt").is_file());
    assert!(repo.join("f2.txt").is_file());
    let apply_count = runner
        .run_args(&repo, vec!["rev-list".into(), "--count".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str();
    assert_eq!(apply_count.trim(), "1"); // still at c0, changes in working tree

    let _ = std::fs::remove_file(&patch_file);
    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn history_pickaxe_and_diff_regex_search() {
    let repo = temp_repo_dir("pickaxe");
    let runner = init_repo_with_commit(&repo).await;

    // Commit 1: introduces calc_total
    std::fs::write(
        repo.join("math.rs"),
        "pub fn calc_total(a: i32) -> i32 { a }\n",
    )
    .unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "add helper", false, false, true)
        .await
        .unwrap();

    // Commit 2: modifies line containing calc_total (occurrence count remains 1)
    std::fs::write(
        repo.join("math.rs"),
        "pub fn calc_total(a: i32, b: i32) -> i32 { a + b }\n",
    )
    .unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "extend helper signature", false, false, true)
        .await
        .unwrap();

    // Commit 3: removes calc_total completely
    std::fs::write(
        repo.join("math.rs"),
        "pub fn sum_values(a: i32, b: i32) -> i32 { a + b }\n",
    )
    .unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "rename helper", false, false, true)
        .await
        .unwrap();

    // 1. Pickaxe (-S): finds commit 1 (added) and commit 3 (removed), NOT commit 2 (same count)
    let pickaxe = load_history_page(
        &runner,
        &repo,
        &HistoryQuery {
            limit: 50,
            skip: 0,
            scope: Some("all".into()),
            search: Some("calc_total".into()),
            search_mode: Some("pickaxe".into()),
            ..Default::default()
        },
        &HashMap::new(),
    )
    .await
    .unwrap();
    let p_summaries: Vec<&str> = pickaxe.rows.iter().map(|r| r.summary.as_str()).collect();
    assert_eq!(p_summaries.len(), 2);
    assert!(p_summaries.contains(&"add helper"));
    assert!(p_summaries.contains(&"rename helper"));
    assert!(!p_summaries.contains(&"extend helper signature"));

    // 2. Diff regex (-G): finds all 3 commits where diff lines match calc_total
    let diff_search = load_history_page(
        &runner,
        &repo,
        &HistoryQuery {
            limit: 50,
            skip: 0,
            scope: Some("all".into()),
            search: Some("calc_total\\(".into()),
            search_mode: Some("diff".into()),
            ..Default::default()
        },
        &HashMap::new(),
    )
    .await
    .unwrap();
    assert_eq!(diff_search.rows.len(), 3);

    // 3. Message mode (--grep): matches commit message only
    let msg_search = load_history_page(
        &runner,
        &repo,
        &HistoryQuery {
            limit: 50,
            skip: 0,
            scope: Some("all".into()),
            search: Some("signature".into()),
            search_mode: Some("message".into()),
            ..Default::default()
        },
        &HashMap::new(),
    )
    .await
    .unwrap();
    assert_eq!(msg_search.rows.len(), 1);
    assert_eq!(msg_search.rows[0].summary, "extend helper signature");

    // 4. Invalid search_mode rejected
    assert!(load_history_page(
        &runner,
        &repo,
        &HistoryQuery {
            limit: 10,
            skip: 0,
            scope: Some("all".into()),
            search: Some("calc".into()),
            search_mode: Some("invalid".into()),
            ..Default::default()
        },
        &HashMap::new(),
    )
    .await
    .is_err());

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn file_history_tracks_renames_and_pagination() {
    let repo = temp_repo_dir("file-history");
    let runner = init_repo_with_commit(&repo).await;

    std::fs::write(repo.join("alpha.txt"), "alpha-a\nalpha-b\nalpha-c\nalpha-d\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "create alpha", false, false, true)
        .await
        .unwrap();

    std::fs::write(repo.join("alpha.txt"), "alpha-a\nalpha-b2\nalpha-c\nalpha-d\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "edit alpha", false, false, true)
        .await
        .unwrap();

    std::fs::rename(repo.join("alpha.txt"), repo.join("beta.txt")).unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "rename alpha to beta", false, false, true)
        .await
        .unwrap();

    std::fs::write(
        repo.join("beta.txt"),
        "alpha-a\nalpha-b2\nalpha-c3\nalpha-d\n",
    )
    .unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "edit beta", false, false, true)
        .await
        .unwrap();

    let page1 = get_file_history(&runner, &repo, "beta.txt", 2, 0)
        .await
        .unwrap();
    assert!(page1.has_more);
    assert_eq!(page1.entries.len(), 2);
    assert_eq!(page1.entries[0].summary, "edit beta");
    assert_eq!(page1.entries[0].status, "M");
    assert_eq!(page1.entries[0].file_path, "beta.txt");
    assert_eq!(page1.entries[1].summary, "rename alpha to beta");
    assert_eq!(page1.entries[1].status, "R");
    assert_eq!(page1.entries[1].orig_path.as_deref(), Some("alpha.txt"));
    assert_eq!(page1.entries[1].file_path, "beta.txt");

    let page2 = get_file_history(&runner, &repo, "beta.txt", 10, 2)
        .await
        .unwrap();
    assert!(!page2.has_more);
    assert_eq!(page2.entries.len(), 2);
    assert_eq!(page2.entries[0].summary, "edit alpha");
    assert_eq!(page2.entries[0].file_path, "alpha.txt");
    assert_eq!(page2.entries[1].summary, "create alpha");
    assert_eq!(page2.entries[1].status, "A");
    assert_eq!(page2.entries[1].file_path, "alpha.txt");

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn partial_stash_and_stash_file_preview() {
    let repo = temp_repo_dir("stash-preview");
    let runner = init_repo_with_commit(&repo).await;

    // Modify tracked file + add two untracked files
    std::fs::write(repo.join("app.txt"), "line1\nchanged\nline3\n").unwrap();
    std::fs::write(repo.join("keep_me.txt"), "stay in worktree\n").unwrap();
    std::fs::write(repo.join("stash_me.txt"), "go into stash\n").unwrap();

    // Partial stash only app.txt and stash_me.txt (leaving keep_me.txt untouched!)
    let paths = vec!["app.txt".to_string(), "stash_me.txt".to_string()];
    save_stash(&runner, &repo, Some("partial stash"), true, false, Some(&paths))
        .await
        .unwrap();

    assert!(repo.join("keep_me.txt").is_file());
    assert!(!repo.join("stash_me.txt").exists());

    // Inspect stash files (both tracked + untracked)
    let files = get_stash_files(&runner, &repo, "stash@{0}").await.unwrap();
    assert_eq!(files.len(), 2);
    let tracked = files.iter().find(|f| f.path == "app.txt").unwrap();
    assert_eq!(tracked.status, "M");
    assert!(!tracked.is_untracked);
    let untracked = files.iter().find(|f| f.path == "stash_me.txt").unwrap();
    assert_eq!(untracked.status, "A");
    assert!(untracked.is_untracked);

    // Fetch per-file diffs for both tracked and untracked files
    let d1 = get_stash_file_diff(&runner, &repo, "stash@{0}", "app.txt", false, false, 3)
        .await
        .unwrap();
    assert_eq!(d1.additions, 1);
    assert_eq!(d1.deletions, 1);

    let d2 = get_stash_file_diff(&runner, &repo, "stash@{0}", "stash_me.txt", true, false, 3)
        .await
        .unwrap();
    assert_eq!(d2.additions, 1);
    assert_eq!(d2.deletions, 0);

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn commit_template_and_recent_messages() {
    let repo = temp_repo_dir("commit-helper");
    let runner = init_repo_with_commit(&repo).await;

    // 1. No template initially
    assert!(get_commit_template(&runner, &repo).await.unwrap().is_none());

    // 2. Fallback .gitmessage with '#' comment lines stripped
    std::fs::write(
        repo.join(".gitmessage"),
        "# comment header\nfeat(ui): \n\n# details below\n- change 1\n",
    )
    .unwrap();
    let tmpl = get_commit_template(&runner, &repo).await.unwrap().unwrap();
    assert_eq!(tmpl, "feat(ui): \n\n- change 1");

    // 3. Explicit commit.template overrides .gitmessage
    std::fs::write(repo.join("custom.tmpl"), "fix: custom template\n").unwrap();
    runner
        .run_args(
            &repo,
            vec!["config".into(), "commit.template".into(), "custom.tmpl".into()],
        )
        .await
        .unwrap();
    let custom = get_commit_template(&runner, &repo).await.unwrap().unwrap();
    assert_eq!(custom, "fix: custom template");

    // 4. Recent commit messages (preserves body & deduplicates)
    std::fs::write(repo.join("a.txt"), "1\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "feat: add feature\n\nbody details", false, false, true)
        .await
        .unwrap();

    std::fs::write(repo.join("a.txt"), "2\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "feat: add feature\n\nbody details", false, false, true)
        .await
        .unwrap();

    let recent = get_recent_commit_messages(&runner, &repo, 10).await.unwrap();
    assert_eq!(recent.len(), 2); // deduplicated ("feat: add feature" + "initial commit")
    assert_eq!(recent[0].summary, "feat: add feature");
    assert_eq!(recent[0].body, "body details");

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn visual_bisect_locates_culprit_and_resets() {
    let repo = temp_repo_dir("bisect");
    let runner = init_repo_with_commit(&repo).await;

    let rev_head = |r: &GitRunner, p: &std::path::Path| {
        let r = r.clone();
        let p = p.to_path_buf();
        async move {
            r.run_args(&p, vec!["rev-parse".into(), "HEAD".into()])
                .await
                .unwrap()
                .stdout_str()
                .trim()
                .to_string()
        }
    };

    let c0 = rev_head(&runner, &repo).await;

    // c1 (good)
    std::fs::write(repo.join("status.txt"), "OK v1\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "good v1", false, false, true).await.unwrap();

    // c2 (good)
    std::fs::write(repo.join("status.txt"), "OK v2\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "good v2", false, false, true).await.unwrap();

    // c3 (BUG INTRODUCED HERE!)
    std::fs::write(repo.join("status.txt"), "BUG v3\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "introduce bug", false, false, true)
        .await
        .unwrap();
    let bug_oid = rev_head(&runner, &repo).await;

    // c4 (still buggy)
    std::fs::write(repo.join("status.txt"), "BUG v4\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "later change", false, false, true)
        .await
        .unwrap();

    assert!(!get_bisect_state(&runner, &repo).await.unwrap().active);

    // 1-click mark HEAD bad (auto-starts bisect) and c0 good
    let mut trace: Vec<String> = Vec::new();
    let s1 = bisect_action(&runner, &repo, "bad", Some("HEAD"))
        .await
        .unwrap();
    trace.push(format!("s1 (bad HEAD): out={:?} state={:?}", s1.output, s1.state));
    assert!(s1.state.active);
    let s2 = bisect_action(&runner, &repo, "good", Some(&c0))
        .await
        .unwrap();
    trace.push(format!("s2 (good c0): out={:?} state={:?}", s2.output, s2.state));
    let mut cur = s2.state;

    let mut guard = 0;
    while cur.culprit_oid.is_none() && guard < 10 {
        guard += 1;
        let head = rev_head(&runner, &repo).await;
        let content = std::fs::read_to_string(repo.join("status.txt")).unwrap_or_default();
        let verdict = if content.contains("BUG") { "bad" } else { "good" };
        let step = bisect_action(&runner, &repo, verdict, None)
            .await
            .unwrap();
        trace.push(format!(
            "iter {guard}: head={head} status={content:?} verdict={verdict} out={:?} state={:?}",
            step.output, step.state
        ));
        cur = step.state;
    }

    if cur.culprit_oid.as_deref() != Some(bug_oid.as_str()) {
        let git_ver = runner
            .run_args(&repo, vec!["--version".into()])
            .await
            .map(|o| o.stdout_str())
            .unwrap_or_default();
        let refs_raw = runner
            .run(gitman_lib::git::runner::RunOptions {
                cwd: Some(&repo),
                args: vec!["for-each-ref".into(), "refs/bisect".into()],
                non_interactive: true,
                allow_nonzero: true,
                ..Default::default()
            })
            .await
            .map(|o| format!("code={} out={:?} err={:?}", o.code, o.stdout_str(), o.stderr))
            .unwrap_or_default();
        let bisect_log = std::fs::read_to_string(repo.join(".git").join("BISECT_LOG"))
            .unwrap_or_else(|e| format!("<err: {e}>"));
        let log_graph = runner
            .run_args(&repo, vec!["log".into(), "--oneline".into(), "--all".into()])
            .await
            .map(|o| o.stdout_str())
            .unwrap_or_default();
        panic!(
            "bisect did not locate culprit!\nexpected: {}\nactual state: {:#?}\ngit: {}\nrefs/bisect: {}\nBISECT_LOG:\n{}\nlog:\n{}\ntrace:\n{}",
            bug_oid,
            cur,
            git_ver.trim(),
            refs_raw,
            bisect_log,
            log_graph,
            trace.join("\n")
        );
    }
    assert_eq!(cur.culprit_summary.as_deref(), Some("introduce bug"));

    // Reset returns cleanly to main
    let done = bisect_action(&runner, &repo, "reset", None).await.unwrap();
    assert!(!done.state.active);
    let sym = runner
        .run_args(&repo, vec!["symbolic-ref".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str();
    assert_eq!(sym.trim(), "refs/heads/main");

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn submodule_list_deinit_update_and_sync() {
    let sub_origin = temp_repo_dir("sub-origin");
    let main_repo = temp_repo_dir("sub-main");

    let runner = init_repo_with_commit(&sub_origin).await;
    let _ = init_repo_with_commit(&main_repo).await;

    // No .gitmodules yet -> empty list
    assert!(list_submodules(&runner, &main_repo).await.unwrap().is_empty());

    // Allow local file transport only inside this isolated test repo
    runner
        .run_args(
            &main_repo,
            vec!["config".into(), "--local".into(), "protocol.file.allow".into(), "always".into()],
        )
        .await
        .unwrap();

    // Add submodule via git CLI (normalize slashes so Windows .gitmodules URL matches cleanly)
    let sub_url = sub_origin.to_string_lossy().replace('\\', "/");
    runner
        .run_args(
            &main_repo,
            vec![
                "-c".into(),
                "protocol.file.allow=always".into(),
                "submodule".into(),
                "add".into(),
                sub_url.clone(),
                "libs/sub".into(),
            ],
        )
        .await
        .unwrap();
    commit(&runner, &main_repo, "add submodule libs/sub", false, false, true)
        .await
        .unwrap();

    // 1. Clean initialized submodule
    let list = list_submodules(&runner, &main_repo).await.unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].path, "libs/sub");
    assert_eq!(list[0].state, "clean");
    assert!(list[0].initialized);
    assert_eq!(list[0].url.as_deref(), Some(sub_url.as_str()));

    // 2. Deinit -> becomes uninitialized
    deinit_submodule(&runner, &main_repo, "libs/sub", true)
        .await
        .unwrap();
    let list_after_deinit = list_submodules(&runner, &main_repo).await.unwrap();
    assert_eq!(list_after_deinit.len(), 1);
    assert_eq!(list_after_deinit[0].state, "uninitialized");
    assert!(!list_after_deinit[0].initialized);

    // 3. Sync + Update --init --recursive -> becomes clean & initialized again
    let _ = sync_submodules(&runner, &main_repo, None, true).await.unwrap();
    update_submodules_stream(
        &runner,
        &main_repo,
        Some("libs/sub"),
        true,
        true,
        false,
        None,
        |_| {},
    )
    .await
    .unwrap();
    let list_reinit = list_submodules(&runner, &main_repo).await.unwrap();
    assert_eq!(list_reinit[0].state, "clean");
    assert!(list_reinit[0].initialized);

    // 4. Advance commit inside submodule -> becomes modified (+)
    let sub_workdir = main_repo.join("libs/sub");
    runner
        .run_args(&sub_workdir, vec!["config".into(), "user.name".into(), "GitMan Test".into()])
        .await
        .unwrap();
    runner
        .run_args(&sub_workdir, vec!["config".into(), "user.email".into(), "test@marchingtech.dev".into()])
        .await
        .unwrap();
    std::fs::write(sub_workdir.join("extra.txt"), "changed\n").unwrap();
    stage_all(&runner, &sub_workdir).await.unwrap();
    commit(&runner, &sub_workdir, "sub local commit", false, false, true)
        .await
        .unwrap();

    let list_modified = list_submodules(&runner, &main_repo).await.unwrap();
    assert_eq!(list_modified[0].state, "modified");
    assert!(list_modified[0].initialized);

    let _ = std::fs::remove_dir_all(&main_repo);
    let _ = std::fs::remove_dir_all(&sub_origin);
}

#[tokio::test]
async fn list_repo_files_and_read_working_file_checks() {
    let repo = temp_repo_dir("files-view");
    let runner = init_repo_with_commit(&repo).await;

    // Create nested tracked file, untracked file, ignored file, and binary file
    std::fs::create_dir_all(repo.join("src/utils")).unwrap();
    std::fs::write(repo.join(".gitignore"), "ignored.log\n").unwrap();
    std::fs::write(repo.join("src/utils/helper.rs"), "pub fn hi() {}\n").unwrap();
    std::fs::write(repo.join("ignored.log"), "secret\n").unwrap();
    std::fs::write(repo.join("blob.bin"), [0u8, 159, 146, 150, 0, 1]).unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "add files", false, false, true)
        .await
        .unwrap();

    // Untracked non-ignored file
    std::fs::write(repo.join("notes.md"), "# Hello\nWorld\n").unwrap();

    let files = list_repo_files(&runner, &repo).await.unwrap();
    let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
    assert!(paths.contains(&"app.txt"));
    assert!(paths.contains(&"src/utils/helper.rs"));
    assert!(paths.contains(&"notes.md"));
    assert!(paths.contains(&"blob.bin"));
    assert!(!paths.contains(&"ignored.log"));

    let notes = files.iter().find(|f| f.path == "notes.md").unwrap();
    assert!(!notes.tracked);
    let helper = files.iter().find(|f| f.path == "src/utils/helper.rs").unwrap();
    assert!(helper.tracked);

    // Read text file
    let content = read_working_file(&repo, "notes.md").unwrap();
    assert!(!content.is_binary);
    assert!(!content.truncated);
    assert_eq!(content.line_count, 2);
    assert!(content.content.contains("# Hello"));

    // Read binary file
    let bin = read_working_file(&repo, "blob.bin").unwrap();
    assert!(bin.is_binary);
    assert!(bin.content.is_empty());

    // Reject path traversal
    assert!(read_working_file(&repo, "../outside.txt").is_err());

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn diff_context_lines_across_all_sources() {
    let repo = temp_repo_dir("diff-context");
    let runner = init_repo_with_commit(&repo).await;

    // Create a 30-line file and commit it
    let base_lines: Vec<String> = (1..=30).map(|i| format!("base line {i}")).collect();
    std::fs::write(repo.join("long.txt"), base_lines.join("\n") + "\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "add long.txt", false, false, true)
        .await
        .unwrap();

    // Commit 2: modify line 15
    let mut v2_lines = base_lines.clone();
    v2_lines[14] = "commit v2 line 15".to_string();
    std::fs::write(repo.join("long.txt"), v2_lines.join("\n") + "\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "update line 15", false, false, true)
        .await
        .unwrap();
    let head_oid = runner
        .run_args(&repo, vec!["rev-parse".into(), "HEAD".into()])
        .await
        .unwrap()
        .stdout_str()
        .trim()
        .to_string();

    // 1. Commit source
    let c_resp = get_diff_context_lines(
        &runner,
        &repo,
        &DiffContextSource::Commit {
            oid: head_oid.clone(),
            file_path: "long.txt".into(),
        },
        &[
            LineRangeRequest { start_line: 1, end_line: 3 },
            LineRangeRequest { start_line: 15, end_line: 15 },
            LineRangeRequest { start_line: 29, end_line: 30 },
        ],
    )
    .await
    .unwrap();
    assert_eq!(c_resp.total_lines, 30);
    assert_eq!(c_resp.lines.len(), 6);
    assert_eq!(c_resp.lines[0].content, "base line 1");
    assert_eq!(c_resp.lines[3].line_no, 15);
    assert_eq!(c_resp.lines[3].content, "commit v2 line 15");
    assert_eq!(c_resp.lines[5].line_no, 30);

    // 2. Compare source (target_oid)
    let cmp_resp = get_diff_context_lines(
        &runner,
        &repo,
        &DiffContextSource::Compare {
            target_oid: head_oid.clone(),
            file_path: "long.txt".into(),
        },
        &[LineRangeRequest { start_line: 14, end_line: 16 }],
    )
    .await
    .unwrap();
    assert_eq!(cmp_resp.total_lines, 30);
    assert_eq!(cmp_resp.lines[1].content, "commit v2 line 15");

    // 3. StagedIndex vs WorkingTree distinction
    let mut staged_lines = v2_lines.clone();
    staged_lines[1] = "staged line 2".to_string();
    std::fs::write(repo.join("long.txt"), staged_lines.join("\n") + "\n").unwrap();
    stage_all(&runner, &repo).await.unwrap();

    let mut wt_lines = staged_lines.clone();
    wt_lines[1] = "worktree line 2".to_string();
    std::fs::write(repo.join("long.txt"), wt_lines.join("\n") + "\n").unwrap();

    let idx_resp = get_diff_context_lines(
        &runner,
        &repo,
        &DiffContextSource::StagedIndex {
            file_path: "long.txt".into(),
        },
        &[LineRangeRequest { start_line: 2, end_line: 2 }],
    )
    .await
    .unwrap();
    assert_eq!(idx_resp.lines[0].content, "staged line 2");

    let wt_resp = get_diff_context_lines(
        &runner,
        &repo,
        &DiffContextSource::WorkingTree {
            file_path: "long.txt".into(),
        },
        &[LineRangeRequest { start_line: 2, end_line: 2 }],
    )
    .await
    .unwrap();
    assert_eq!(wt_resp.lines[0].content, "worktree line 2");

    // 4. Stash source
    save_stash(&runner, &repo, Some("ctx stash"), false, false, None)
        .await
        .unwrap();
    let stash_resp = get_diff_context_lines(
        &runner,
        &repo,
        &DiffContextSource::Stash {
            ref_name: "stash@{0}".into(),
            file_path: "long.txt".into(),
            is_untracked: false,
        },
        &[LineRangeRequest { start_line: 2, end_line: 2 }],
    )
    .await
    .unwrap();
    assert_eq!(stash_resp.total_lines, 30);
    assert_eq!(stash_resp.lines[0].content, "worktree line 2");

    let _ = std::fs::remove_dir_all(&repo);
}

#[tokio::test]
async fn read_and_write_working_file_safely() {
    let repo = temp_repo_dir("write-working-file");
    let outside = temp_repo_dir("write-working-outside");
    let runner = init_repo_with_commit(&repo).await;

    // Create a nested file with CRLF endings
    std::fs::create_dir_all(repo.join("src")).unwrap();
    std::fs::write(repo.join("src/note.txt"), "hello\r\nworld\r\n").unwrap();

    // 1. Valid edit on tracked file updates disk, metadata, and git status
    let saved = write_working_file(&repo, "app.txt", "line1\nline2-edited\nline3\nline4\n")
        .expect("should write tracked working file");
    assert_eq!(saved.path, "app.txt");
    assert_eq!(saved.line_count, 4);
    assert_eq!(saved.size, "line1\nline2-edited\nline3\nline4\n".len() as u64);
    assert!(!saved.is_binary && !saved.truncated);

    let reread = read_working_file(&repo, "app.txt").unwrap();
    assert_eq!(reread.content, "line1\nline2-edited\nline3\nline4\n");

    let st = get_status(&runner, &repo).await.unwrap();
    assert!(st.unstaged.iter().any(|e| e.path == "app.txt"));

    // 2. CRLF preservation round-trip
    let crlf_saved = write_working_file(&repo, "src/note.txt", "alpha\r\nbeta\r\n").unwrap();
    assert_eq!(crlf_saved.content, "alpha\r\nbeta\r\n");
    assert_eq!(
        std::fs::read(repo.join("src/note.txt")).unwrap(),
        b"alpha\r\nbeta\r\n"
    );

    // 3. Reject invalid paths, directories, and .git internals
    assert!(write_working_file(&repo, "", "x").is_err());
    assert!(write_working_file(&repo, "../escape.txt", "x").is_err());
    assert!(write_working_file(&repo, "/etc/passwd", "x").is_err());
    assert!(write_working_file(&repo, ".git/config", "x").is_err());
    assert!(write_working_file(&repo, "src", "x").is_err());
    assert!(write_working_file(&repo, "nonexistent.txt", "x").is_err());

    // 4. Reject symlink escaping outside the repository (Unix)
    #[cfg(unix)]
    {
        let secret = outside.join("secret.txt");
        std::fs::write(&secret, "original-secret").unwrap();
        std::os::unix::fs::symlink(&secret, repo.join("escape_link.txt")).unwrap();
        assert!(write_working_file(&repo, "escape_link.txt", "hacked").is_err());
        assert_eq!(std::fs::read_to_string(&secret).unwrap(), "original-secret");
    }

    let _ = std::fs::remove_dir_all(&repo);
    let _ = std::fs::remove_dir_all(&outside);
}

#[tokio::test]
async fn file_branch_diff_across_worktree_head_and_edge_cases() {
    let repo = temp_repo_dir("file-branch-diff");
    let runner = init_repo_with_commit(&repo).await;

    // Seed baseline files on `main`
    std::fs::write(repo.join("shared.txt"), "alpha\nbeta\ngamma\n").unwrap();
    std::fs::write(repo.join("same.txt"), "unchanged\n").unwrap();
    std::fs::write(repo.join("only_main.txt"), "main-only-line\n").unwrap();
    std::fs::write(repo.join("blob.bin"), [0u8, 1, 2, 3, 4]).unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "seed baseline", false, false, true)
        .await
        .unwrap();

    // Branch off to `feat/file-diff`
    create_branch(&runner, &repo, "feat/file-diff", None, true)
        .await
        .unwrap();

    // Committed changes on `feat/file-diff`
    std::fs::write(repo.join("shared.txt"), "alpha\n  beta  \ngamma-committed\n").unwrap();
    std::fs::write(repo.join("only_feat.txt"), "feat-a\nfeat-b\n").unwrap();
    std::fs::write(repo.join("blob.bin"), [0u8, 1, 9, 9, 4]).unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "feat edits", false, false, true)
        .await
        .unwrap();

    // Uncommitted working-tree edit on `shared.txt` + untracked file
    std::fs::write(
        repo.join("shared.txt"),
        "alpha\n  beta  \ngamma-committed\nworktree-extra\n",
    )
    .unwrap();
    std::fs::write(repo.join("untracked_new.txt"), "u1\nu2\n").unwrap();

    // 1. Working tree vs `main` includes uncommitted line
    let wt_res = get_file_branch_diff(
        &runner,
        &repo,
        "shared.txt",
        "main",
        "workingTree",
        false,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(wt_res.status, "modified");
    assert!(wt_res.exists_in_branch && wt_res.exists_in_current);
    assert_eq!(wt_res.branch_short_oid.len(), 7);
    assert!(wt_res.diff.raw_diff.contains("+worktree-extra"));
    assert!(wt_res.diff.raw_diff.contains("+gamma-committed"));
    assert!(wt_res.diff.raw_diff.contains("-gamma"));

    // 2. Reversed working tree vs `main` swaps additions & deletions
    let rev_res = get_file_branch_diff(
        &runner,
        &repo,
        "shared.txt",
        "main",
        "workingTree",
        true,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(rev_res.status, "modified");
    assert!(rev_res.reversed);
    assert!(rev_res.diff.raw_diff.contains("-worktree-extra"));
    assert!(rev_res.diff.raw_diff.contains("+gamma"));

    // 3. HEAD vs `main` excludes uncommitted `worktree-extra`
    let head_res = get_file_branch_diff(
        &runner,
        &repo,
        "shared.txt",
        "main",
        "head",
        false,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(head_res.status, "modified");
    assert!(!head_res.diff.raw_diff.contains("worktree-extra"));
    assert!(head_res.diff.raw_diff.contains("+gamma-committed"));

    // 4. Ignore whitespace (`-w`) drops whitespace-only change on `beta`
    let head_ws = get_file_branch_diff(
        &runner,
        &repo,
        "shared.txt",
        "main",
        "head",
        false,
        true,
        3,
    )
    .await
    .unwrap();
    assert_eq!(head_ws.status, "modified");
    assert!(!head_ws.diff.raw_diff.contains("-beta"));
    assert!(head_ws.diff.raw_diff.contains("+gamma-committed"));

    // 5. Identical file returns `identical` with empty hunks
    let same_res = get_file_branch_diff(
        &runner,
        &repo,
        "same.txt",
        "main",
        "workingTree",
        false,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(same_res.status, "identical");
    assert!(same_res.diff.hunks.is_empty());

    // 6. Tracked file only on current branch returns `only_in_current` with full additions
    let only_cur_tracked = get_file_branch_diff(
        &runner,
        &repo,
        "only_feat.txt",
        "main",
        "workingTree",
        false,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(only_cur_tracked.status, "only_in_current");
    assert!(!only_cur_tracked.exists_in_branch && only_cur_tracked.exists_in_current);
    assert_eq!(only_cur_tracked.diff.additions, 2);
    assert_eq!(only_cur_tracked.diff.deletions, 0);

    // 7. Untracked file in workingTree returns `only_in_current` (both normal & reversed)
    let untracked_wt = get_file_branch_diff(
        &runner,
        &repo,
        "untracked_new.txt",
        "main",
        "workingTree",
        false,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(untracked_wt.status, "only_in_current");
    assert_eq!(untracked_wt.diff.additions, 2);

    let untracked_wt_rev = get_file_branch_diff(
        &runner,
        &repo,
        "untracked_new.txt",
        "main",
        "workingTree",
        true,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(untracked_wt_rev.status, "only_in_current");
    assert_eq!(untracked_wt_rev.diff.deletions, 2);

    // 8. Untracked file compared via HEAD returns `missing_both`
    let untracked_head = get_file_branch_diff(
        &runner,
        &repo,
        "untracked_new.txt",
        "main",
        "head",
        false,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(untracked_head.status, "missing_both");
    assert!(!untracked_head.exists_in_branch && !untracked_head.exists_in_current);

    // 9. File existing only in target branch when comparing HEAD returns `only_in_branch`
    std::fs::remove_file(repo.join("only_main.txt")).unwrap();
    stage_all(&runner, &repo).await.unwrap();
    commit(&runner, &repo, "delete only_main", false, false, true)
        .await
        .unwrap();
    let only_branch_head = get_file_branch_diff(
        &runner,
        &repo,
        "only_main.txt",
        "main",
        "head",
        false,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(only_branch_head.status, "only_in_branch");
    assert!(only_branch_head.exists_in_branch && !only_branch_head.exists_in_current);
    assert_eq!(only_branch_head.diff.deletions, 1);

    // 10. Binary file diff detected accurately
    let bin_diff = get_file_branch_diff(
        &runner,
        &repo,
        "blob.bin",
        "main",
        "workingTree",
        false,
        false,
        3,
    )
    .await
    .unwrap();
    assert_eq!(bin_diff.status, "modified");
    assert!(bin_diff.diff.is_binary);

    // 11. Security & input validation
    assert!(
        get_file_branch_diff(&runner, &repo, "../escape.txt", "main", "workingTree", false, false, 3)
            .await
            .is_err()
    );
    assert!(
        get_file_branch_diff(&runner, &repo, "shared.txt", "--all", "workingTree", false, false, 3)
            .await
            .is_err()
    );
    assert!(
        get_file_branch_diff(&runner, &repo, "shared.txt", "main", "invalid", false, false, 3)
            .await
            .is_err()
    );
    assert!(
        get_file_branch_diff(&runner, &repo, "shared.txt", "no-such-branch", "workingTree", false, false, 3)
            .await
            .is_err()
    );

    let _ = std::fs::remove_dir_all(&repo);
}

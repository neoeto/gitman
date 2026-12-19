use crate::error::AppResult;
use crate::git::parse::{build_partial_patch, parse_status_v2_z, parse_unified_diff, ParsedDiff, RepoStatus};
use crate::git::runner::{GitRunner, RunOptions};
use std::path::Path;

pub async fn get_status(runner: &GitRunner, repo_path: &Path) -> AppResult<RepoStatus> {
    let out = runner
        .run_args(
            repo_path,
            vec![
                "status".into(),
                "--porcelain=v2".into(),
                "-z".into(),
                "--branch".into(),
                "--untracked-files=all".into(),
            ],
        )
        .await?;
    Ok(parse_status_v2_z(&out.stdout))
}

pub async fn stage_files(runner: &GitRunner, repo_path: &Path, paths: &[String]) -> AppResult<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let mut args = vec!["add".into(), "--".into()];
    args.extend(paths.iter().cloned());
    runner.run_args(repo_path, args).await?;
    Ok(())
}

pub async fn stage_all(runner: &GitRunner, repo_path: &Path) -> AppResult<()> {
    runner.run_args(repo_path, vec!["add".into(), "-A".into()]).await?;
    Ok(())
}

pub async fn unstage_files(runner: &GitRunner, repo_path: &Path, paths: &[String]) -> AppResult<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let mut args = vec!["restore".into(), "--staged".into(), "--".into()];
    args.extend(paths.iter().cloned());
    let res = runner.run_args(repo_path, args).await;
    if res.is_err() {
        // Fallback for unborn HEAD repositories
        let mut rm_args = vec!["rm".into(), "--cached".into(), "-r".into(), "--".into()];
        rm_args.extend(paths.iter().cloned());
        runner.run_args(repo_path, rm_args).await?;
    }
    Ok(())
}

pub async fn unstage_all(runner: &GitRunner, repo_path: &Path) -> AppResult<()> {
    let res = runner
        .run_args(repo_path, vec!["restore".into(), "--staged".into(), ".".into()])
        .await;
    if res.is_err() {
        runner.run_args(repo_path, vec!["reset".into()]).await?;
    }
    Ok(())
}

pub async fn discard_files(
    runner: &GitRunner,
    repo_path: &Path,
    tracked_paths: &[String],
    untracked_paths: &[String],
) -> AppResult<()> {
    if !tracked_paths.is_empty() {
        let mut args = vec!["restore".into(), "--worktree".into(), "--".into()];
        args.extend(tracked_paths.iter().cloned());
        runner.run_args(repo_path, args).await?;
    }
    if !untracked_paths.is_empty() {
        let mut args = vec!["clean".into(), "-fd".into(), "--".into()];
        args.extend(untracked_paths.iter().cloned());
        runner.run_args(repo_path, args).await?;
    }
    Ok(())
}

pub async fn get_file_diff(
    runner: &GitRunner,
    repo_path: &Path,
    file_path: &str,
    staged: bool,
    untracked: bool,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<ParsedDiff> {
    let mut args = vec!["diff".into(), format!("-U{context_lines}")];
    if ignore_whitespace {
        args.push("-w".into());
    }
    if staged {
        args.push("--cached".into());
    }
    if untracked {
        args.push("--no-index".into());
        args.push("--".into());
        args.push(if cfg!(target_os = "windows") {
            "NUL".into()
        } else {
            "/dev/null".into()
        });
        args.push(file_path.to_string());
    } else {
        args.push("--".into());
        args.push(file_path.to_string());
    }

    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args,
            allow_nonzero: untracked, // --no-index exits 1 when files differ
            non_interactive: true,
            ..Default::default()
        })
        .await?;

    Ok(parse_unified_diff(file_path, &out.stdout_str()))
}

pub async fn get_commit_file_diff(
    runner: &GitRunner,
    repo_path: &Path,
    oid: &str,
    file_path: &str,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<ParsedDiff> {
    let mut args = vec![
        "show".into(),
        "--format=".into(),
        format!("-U{context_lines}"),
    ];
    if ignore_whitespace {
        args.push("-w".into());
    }
    args.push(oid.to_string());
    args.push("--".into());
    args.push(file_path.to_string());

    let out = runner.run_args(repo_path, args).await?;
    Ok(parse_unified_diff(file_path, &out.stdout_str()))
}

pub async fn apply_hunk_or_lines(
    runner: &GitRunner,
    repo_path: &Path,
    file_path: &str,
    staged: bool,
    hunk_index: usize,
    selected_line_indices: &[usize],
    action: &str, // "stage" | "unstage" | "discard"
) -> AppResult<()> {
    let diff = get_file_diff(runner, repo_path, file_path, staged, false, false, 3).await?;
    let hunk = diff
        .hunks
        .get(hunk_index)
        .ok_or_else(|| crate::error::AppError::InvalidInput("Hunk index out of range".into()))?;
    let reverse = action != "stage";
    let patch = build_partial_patch(&diff.file_header, hunk, selected_line_indices, reverse)
        .ok_or_else(|| crate::error::AppError::InvalidInput("No lines selected for patch".into()))?;

    let mut args = vec!["apply".into(), "--unidiff-zero".into(), "--whitespace=nowarn".into()];
    if action == "stage" {
        args.push("--cached".into());
    } else if action == "unstage" {
        args.push("--cached".into());
        args.push("--reverse".into());
    } else {
        args.push("--reverse".into());
    }
    args.push("-".into());

    runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args,
            stdin_bytes: Some(patch.into_bytes()),
            non_interactive: true,
            ..Default::default()
        })
        .await?;

    Ok(())
}

pub async fn commit(
    runner: &GitRunner,
    repo_path: &Path,
    message: &str,
    amend: bool,
    sign_off: bool,
    no_verify: bool,
) -> AppResult<String> {
    let mut args = vec!["commit".into(), "-F".into(), "-".into()];
    if amend {
        args.push("--amend".into());
    }
    if sign_off {
        args.push("-s".into());
    }
    if no_verify {
        args.push("--no-verify".into());
    }

    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args,
            stdin_bytes: Some(message.as_bytes().to_vec()),
            non_interactive: true,
            ..Default::default()
        })
        .await?;
    Ok(format!("{}{}", out.stdout_str(), out.stderr).trim().to_string())
}

pub async fn get_last_commit_message(runner: &GitRunner, repo_path: &Path) -> AppResult<String> {
    let out = runner
        .run_args(repo_path, vec!["log".into(), "-1".into(), "--pretty=%B".into()])
        .await?;
    Ok(out.stdout_str().trim_end().to_string())
}

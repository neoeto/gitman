use crate::error::AppResult;
use crate::git::parse::{build_partial_patch, parse_status_v2_z, parse_unified_diff, ParsedDiff, RepoStatus};
use crate::git::runner::{GitRunner, RunOptions};
use serde::Serialize;
use std::path::{Path, PathBuf};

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentCommitMessage {
    pub short_oid: String,
    pub summary: String,
    pub body: String,
    pub full_message: String,
}

pub async fn get_recent_commit_messages(
    runner: &GitRunner,
    repo_path: &Path,
    limit: usize,
) -> AppResult<Vec<RecentCommitMessage>> {
    let lim = limit.clamp(1, 50);
    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec![
                "log".into(),
                format!("-n{lim}"),
                "-z".into(),
                "--format=%h%x1f%s%x1f%B".into(),
            ],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await?;

    if out.code != 0 {
        // Unborn HEAD or empty repository
        return Ok(Vec::new());
    }

    let mut result = Vec::new();
    for rec in out.stdout.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let s = String::from_utf8_lossy(rec);
        let f: Vec<&str> = s.trim_start_matches('\n').splitn(3, '\x1f').collect();
        if f.len() < 3 {
            continue;
        }
        let short_oid = f[0].to_string();
        let full = f[2].replace("\r\n", "\n").trim_end_matches('\n').to_string();
        let (summary, body) = crate::git::ops_rebase::split_commit_message(&full);
        if summary.trim().is_empty() {
            continue;
        }
        if result
            .iter()
            .any(|item: &RecentCommitMessage| item.full_message == full)
        {
            continue;
        }
        result.push(RecentCommitMessage {
            short_oid,
            summary,
            body,
            full_message: full,
        });
    }
    Ok(result)
}

pub async fn get_commit_template(
    runner: &GitRunner,
    repo_path: &Path,
) -> AppResult<Option<String>> {
    let mut candidate: Option<PathBuf> = None;

    if let Ok(out) = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec![
                "config".into(),
                "--path".into(),
                "--get".into(),
                "commit.template".into(),
            ],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await
    {
        if out.code == 0 {
            let raw = out.stdout_str().trim().to_string();
            if !raw.is_empty() {
                let p = PathBuf::from(&raw);
                candidate = Some(if p.is_absolute() { p } else { repo_path.join(p) });
            }
        }
    }

    if candidate.is_none() {
        let fallback = repo_path.join(".gitmessage");
        if fallback.is_file() {
            candidate = Some(fallback);
        }
    }

    let Some(path) = candidate else {
        return Ok(None);
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Ok(None);
    };

    // Strip standard git template comment lines starting with '#'
    let cleaned_lines: Vec<&str> = raw
        .lines()
        .filter(|line| !line.trim_start().starts_with('#'))
        .collect();
    let cleaned = cleaned_lines.join("\n").trim().to_string();
    if cleaned.is_empty() {
        Ok(None)
    } else {
        Ok(Some(cleaned))
    }
}

pub fn add_to_gitignore(repo_path: &Path, pattern: &str) -> AppResult<bool> {
    let clean = pattern.trim().replace('\\', "/");
    if clean.is_empty() || clean.contains('\n') || clean.contains('\r') {
        return Err(crate::error::AppError::InvalidInput(
            "Invalid .gitignore pattern.".into(),
        ));
    }

    let gi_path = repo_path.join(".gitignore");
    let existing = std::fs::read_to_string(&gi_path).unwrap_or_default();
    if existing.lines().any(|line| line.trim() == clean) {
        return Ok(false);
    }

    let mut next = existing;
    if !next.is_empty() && !next.ends_with('\n') {
        next.push('\n');
    }
    next.push_str(&clean);
    next.push('\n');
    std::fs::write(&gi_path, next)?;
    Ok(true)
}

pub fn reveal_in_file_manager(repo_path: &Path, relative_path: Option<&str>) -> AppResult<()> {
    let target = match relative_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(rel) => {
            if Path::new(rel).is_absolute()
                || rel.split(['/', '\\']).any(|seg| seg == "..")
            {
                return Err(crate::error::AppError::InvalidInput(
                    "Invalid relative file path.".into(),
                ));
            }
            let joined = repo_path.join(rel);
            if joined.exists() {
                joined
            } else if let Some(parent) = joined.parent().filter(|p| p.exists()) {
                parent.to_path_buf()
            } else {
                repo_path.to_path_buf()
            }
        }
        None => repo_path.to_path_buf(),
    };

    if !target.exists() {
        return Err(crate::error::AppError::Repo(format!(
            "Path does not exist: {}",
            target.display()
        )));
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if target.is_file() {
            cmd.arg("-R").arg(&target);
        } else {
            cmd.arg(&target);
        }
        crate::git::env::sanitize_child_env_std(&mut cmd);
        cmd.spawn()?;
    }

    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer");
        if target.is_file() {
            cmd.arg(format!("/select,{}", target.display()));
        } else {
            cmd.arg(&target);
        }
        crate::git::env::apply_no_window_std(&mut cmd);
        cmd.spawn()?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let open_dir = if target.is_dir() {
            target.as_path()
        } else {
            target.parent().unwrap_or(repo_path)
        };
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(open_dir);
        cmd.spawn()?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn appends_unique_gitignore_entries() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("gitman-gi-{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();

        assert!(add_to_gitignore(&dir, "dist/output.log").unwrap());
        // Duplicate is ignored
        assert!(!add_to_gitignore(&dir, "dist/output.log").unwrap());
        // Existing file without trailing newline gets newline before append
        std::fs::write(dir.join(".gitignore"), "*.tmp").unwrap();
        assert!(add_to_gitignore(&dir, "secret.env").unwrap());
        let content = std::fs::read_to_string(dir.join(".gitignore")).unwrap();
        assert_eq!(content, "*.tmp\nsecret.env\n");

        // Rejects invalid patterns
        assert!(add_to_gitignore(&dir, "   ").is_err());
        assert!(add_to_gitignore(&dir, "a\nb").is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }
}

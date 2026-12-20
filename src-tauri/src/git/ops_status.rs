use crate::error::{AppError, AppResult};
use crate::git::parse::{build_partial_patch, parse_status_v2_z, parse_unified_diff, ParsedDiff, RepoStatus};
use crate::git::runner::{GitRunner, RunOptions};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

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

const MAX_CONTEXT_FILE_BYTES: usize = 8 * 1024 * 1024;
const MAX_CONTEXT_RETURN_LINES: usize = 50_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DiffContextSource {
    #[serde(rename_all = "camelCase")]
    WorkingTree { file_path: String },
    #[serde(rename_all = "camelCase")]
    StagedIndex { file_path: String },
    #[serde(rename_all = "camelCase")]
    Commit { oid: String, file_path: String },
    #[serde(rename_all = "camelCase")]
    Compare { target_oid: String, file_path: String },
    #[serde(rename_all = "camelCase")]
    Stash {
        ref_name: String,
        file_path: String,
        is_untracked: bool,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineRangeRequest {
    pub start_line: u32,
    pub end_line: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffContextLine {
    pub line_no: u32,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffContextResponse {
    pub total_lines: u32,
    pub truncated: bool,
    pub lines: Vec<DiffContextLine>,
}

fn validate_rel_file_path(file_path: &str) -> AppResult<&str> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || trimmed.contains('\n') || trimmed.contains('\r') {
        return Err(AppError::InvalidInput("Invalid relative file path.".into()));
    }
    let rel = Path::new(trimmed);
    for comp in rel.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::InvalidInput(format!(
                    "Invalid relative file path: {trimmed}"
                )));
            }
            _ => {}
        }
    }
    Ok(trimmed)
}

fn validate_rev_token(rev: &str) -> AppResult<&str> {
    let trimmed = rev.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(AppError::InvalidInput(format!("Invalid revision: {rev}")));
    }
    Ok(trimmed)
}

fn slice_context_lines(
    raw_bytes: &[u8],
    truncated: bool,
    ranges: &[LineRangeRequest],
) -> DiffContextResponse {
    if raw_bytes.is_empty() {
        return DiffContextResponse {
            total_lines: 0,
            truncated,
            lines: Vec::new(),
        };
    }

    let sample_len = raw_bytes.len().min(8192);
    if raw_bytes[..sample_len].contains(&0) {
        return DiffContextResponse {
            total_lines: 0,
            truncated: false,
            lines: Vec::new(),
        };
    }

    let mut content = String::from_utf8_lossy(raw_bytes).into_owned();
    if truncated {
        if let Some(pos) = content.rfind('\n') {
            content.truncate(pos);
        }
    }

    let all_lines: Vec<&str> = content.lines().collect();
    let total_lines = all_lines.len() as u32;
    if ranges.is_empty() || all_lines.is_empty() {
        return DiffContextResponse {
            total_lines,
            truncated,
            lines: Vec::new(),
        };
    }

    let mut picked: BTreeMap<u32, String> = BTreeMap::new();
    let mut hit_cap = false;
    for r in ranges {
        if r.end_line == 0 || r.start_line > r.end_line {
            continue;
        }
        let start = (r.start_line.max(1) as usize).min(all_lines.len() + 1);
        let end = (r.end_line as usize).min(all_lines.len());
        if start > end {
            continue;
        }
        for idx in start..=end {
            if picked.len() >= MAX_CONTEXT_RETURN_LINES {
                hit_cap = true;
                break;
            }
            picked
                .entry(idx as u32)
                .or_insert_with(|| all_lines[idx - 1].to_string());
        }
        if hit_cap {
            break;
        }
    }

    let lines = picked
        .into_iter()
        .map(|(line_no, content)| DiffContextLine { line_no, content })
        .collect();

    DiffContextResponse {
        total_lines,
        truncated: truncated || hit_cap,
        lines,
    }
}

async fn read_git_object_bytes(
    runner: &GitRunner,
    repo_path: &Path,
    spec: String,
) -> AppResult<(Vec<u8>, bool)> {
    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["show".into(), spec],
            allow_nonzero: true,
            non_interactive: true,
            ..Default::default()
        })
        .await?;

    if out.code != 0 {
        return Ok((Vec::new(), false));
    }

    let mut bytes = out.stdout;
    let truncated = bytes.len() > MAX_CONTEXT_FILE_BYTES;
    if truncated {
        bytes.truncate(MAX_CONTEXT_FILE_BYTES);
    }
    Ok((bytes, truncated))
}

pub async fn get_diff_context_lines(
    runner: &GitRunner,
    repo_path: &Path,
    source: &DiffContextSource,
    ranges: &[LineRangeRequest],
) -> AppResult<DiffContextResponse> {
    let (bytes, truncated) = match source {
        DiffContextSource::WorkingTree { file_path } => {
            let rel = validate_rel_file_path(file_path)?;
            let full = repo_path.join(rel);
            let Ok(meta) = std::fs::metadata(&full) else {
                return Ok(DiffContextResponse {
                    total_lines: 0,
                    truncated: false,
                    lines: Vec::new(),
                });
            };
            if meta.is_dir() {
                return Ok(DiffContextResponse {
                    total_lines: 0,
                    truncated: false,
                    lines: Vec::new(),
                });
            }
            let file = std::fs::File::open(&full)?;
            let cap = (meta.len() as usize).min(MAX_CONTEXT_FILE_BYTES + 1);
            let mut buf = Vec::with_capacity(cap);
            file.take((MAX_CONTEXT_FILE_BYTES + 1) as u64)
                .read_to_end(&mut buf)?;
            let trunc = buf.len() > MAX_CONTEXT_FILE_BYTES;
            if trunc {
                buf.truncate(MAX_CONTEXT_FILE_BYTES);
            }
            (buf, trunc)
        }
        DiffContextSource::StagedIndex { file_path } => {
            let rel = validate_rel_file_path(file_path)?.replace('\\', "/");
            read_git_object_bytes(runner, repo_path, format!(":0:{rel}")).await?
        }
        DiffContextSource::Commit { oid, file_path } => {
            let rev = validate_rev_token(oid)?;
            let rel = validate_rel_file_path(file_path)?.replace('\\', "/");
            read_git_object_bytes(runner, repo_path, format!("{rev}:{rel}")).await?
        }
        DiffContextSource::Compare {
            target_oid,
            file_path,
        } => {
            let rev = validate_rev_token(target_oid)?;
            let rel = validate_rel_file_path(file_path)?.replace('\\', "/");
            read_git_object_bytes(runner, repo_path, format!("{rev}:{rel}")).await?
        }
        DiffContextSource::Stash {
            ref_name,
            file_path,
            is_untracked,
        } => {
            let rev = validate_rev_token(ref_name)?;
            let rel = validate_rel_file_path(file_path)?.replace('\\', "/");
            let spec = if *is_untracked {
                format!("{rev}^3:{rel}")
            } else {
                format!("{rev}:{rel}")
            };
            read_git_object_bytes(runner, repo_path, spec).await?
        }
    };

    Ok(slice_context_lines(&bytes, truncated, ranges))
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

    #[test]
    fn slices_context_lines_cleanly_with_dedup_and_bounds() {
        let raw = b"line1\nline2\r\nline3\nline4\nline5\n";
        let resp = slice_context_lines(
            raw,
            false,
            &[
                LineRangeRequest { start_line: 4, end_line: 10 },
                LineRangeRequest { start_line: 2, end_line: 4 },
                LineRangeRequest { start_line: 0, end_line: 1 },
            ],
        );
        assert_eq!(resp.total_lines, 5);
        assert!(!resp.truncated);
        assert_eq!(
            resp.lines,
            vec![
                DiffContextLine { line_no: 1, content: "line1".into() },
                DiffContextLine { line_no: 2, content: "line2".into() },
                DiffContextLine { line_no: 3, content: "line3".into() },
                DiffContextLine { line_no: 4, content: "line4".into() },
                DiffContextLine { line_no: 5, content: "line5".into() },
            ]
        );

        let meta_only = slice_context_lines(raw, false, &[]);
        assert_eq!(meta_only.total_lines, 5);
        assert!(meta_only.lines.is_empty());

        let binary = slice_context_lines(b"abc\0def\n", false, &[LineRangeRequest { start_line: 1, end_line: 1 }]);
        assert_eq!(binary.total_lines, 0);
        assert!(binary.lines.is_empty());
    }

    #[test]
    fn validates_context_paths_and_revs() {
        assert!(validate_rel_file_path("src/main.rs").is_ok());
        assert!(validate_rel_file_path("../secret").is_err());
        assert!(validate_rel_file_path("/etc/passwd").is_err());
        assert!(validate_rel_file_path("").is_err());

        assert!(validate_rev_token("HEAD").is_ok());
        assert!(validate_rev_token("stash@{0}").is_ok());
        assert!(validate_rev_token("--all").is_err());
        assert!(validate_rev_token("a b").is_err());
    }
}

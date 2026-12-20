use crate::error::{AppError, AppResult};
use crate::git::gix_reader::inspect_repo_dirs;
use crate::git::runner::{GitRunner, RunOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationState {
    /// "none" | "merge" | "rebase" | "cherry-pick" | "revert" | "bisect"
    pub kind: String,
    pub message: Option<String>,
    pub step: Option<u32>,
    pub total_steps: Option<u32>,
    pub head_name: Option<String>,
}

pub fn detect_operation_state(repo_path: &Path) -> OperationState {
    let Ok(dirs) = inspect_repo_dirs(repo_path) else {
        return OperationState {
            kind: "none".into(),
            message: None,
            step: None,
            total_steps: None,
            head_name: None,
        };
    };
    let gd = dirs.git_dir;

    if gd.join("rebase-merge").exists() || gd.join("rebase-apply").exists() {
        let dir = if gd.join("rebase-merge").exists() {
            gd.join("rebase-merge")
        } else {
            gd.join("rebase-apply")
        };
        let step = std::fs::read_to_string(dir.join("msgnum"))
            .ok()
            .and_then(|s| s.trim().parse().ok());
        let total_steps = std::fs::read_to_string(dir.join("end"))
            .ok()
            .and_then(|s| s.trim().parse().ok());
        let head_name = std::fs::read_to_string(dir.join("head-name"))
            .ok()
            .map(|s| s.trim().strip_prefix("refs/heads/").unwrap_or(s.trim()).to_string());
        let message = std::fs::read_to_string(dir.join("message")).ok();
        return OperationState {
            kind: "rebase".into(),
            message,
            step,
            total_steps,
            head_name,
        };
    }

    if gd.join("MERGE_HEAD").exists() {
        let message = std::fs::read_to_string(gd.join("MERGE_MSG")).ok();
        return OperationState {
            kind: "merge".into(),
            message,
            step: None,
            total_steps: None,
            head_name: None,
        };
    }

    if gd.join("CHERRY_PICK_HEAD").exists() {
        let message = std::fs::read_to_string(gd.join("MERGE_MSG")).ok();
        return OperationState {
            kind: "cherry-pick".into(),
            message,
            step: None,
            total_steps: None,
            head_name: None,
        };
    }

    if gd.join("REVERT_HEAD").exists() {
        let message = std::fs::read_to_string(gd.join("MERGE_MSG")).ok();
        return OperationState {
            kind: "revert".into(),
            message,
            step: None,
            total_steps: None,
            head_name: None,
        };
    }

    if gd.join("BISECT_LOG").exists() || gd.join("BISECT_START").exists() {
        return OperationState {
            kind: "bisect".into(),
            message: None,
            step: None,
            total_steps: None,
            head_name: None,
        };
    }

    OperationState {
        kind: "none".into(),
        message: None,
        step: None,
        total_steps: None,
        head_name: None,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictContent {
    pub path: String,
    pub conflict_code: String,
    pub has_base: bool,
    pub has_ours: bool,
    pub has_theirs: bool,
    pub base: String,
    pub ours: String,
    pub theirs: String,
    pub working: String,
    pub is_binary: bool,
    pub ours_label: String,
    pub theirs_label: String,
    pub base_label: String,
}

fn short_oid(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() > 7 {
        trimmed[..7].to_string()
    } else {
        trimmed.to_string()
    }
}

fn extract_merge_source(merge_msg: Option<&str>) -> Option<String> {
    let first_line = merge_msg?.lines().next()?.trim();
    // Common git merge messages:
    // "Merge branch 'feat/foo'"
    // "Merge remote-tracking branch 'origin/main'"
    // "Merge commit 'abcdef1'"
    // "Merge tag 'v1.0'"
    if let Some(start) = first_line.find('\'') {
        if let Some(end) = first_line[start + 1..].find('\'') {
            let name = first_line[start + 1..start + 1 + end].trim();
            if !name.is_empty() {
                return Some(name.to_string());
            }
        }
    }
    None
}

async fn resolve_conflict_labels(
    runner: &GitRunner,
    repo_path: &Path,
) -> (String, String, String) {
    let op = detect_operation_state(repo_path);
    let current_branch = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["branch".into(), "--show-current".into()],
            allow_nonzero: true,
            non_interactive: true,
            ..Default::default()
        })
        .await
        .ok()
        .and_then(|o| {
            let s = o.stdout_str().trim().to_string();
            if o.code == 0 && !s.is_empty() {
                Some(s)
            } else {
                None
            }
        });

    let git_dir = inspect_repo_dirs(repo_path).ok().map(|d| d.git_dir);
    let read_git_file = |name: &str| {
        git_dir
            .as_ref()
            .and_then(|gd| std::fs::read_to_string(gd.join(name)).ok())
    };

    match op.kind.as_str() {
        "rebase" => {
            let ours = current_branch
                .map(|b| format!("HEAD ({b})"))
                .unwrap_or_else(|| "onto / HEAD".to_string());
            let theirs = op
                .head_name
                .or_else(|| read_git_file("REBASE_HEAD").map(|s| short_oid(&s)))
                .unwrap_or_else(|| "replaying".to_string());
            (ours, theirs, "Base".to_string())
        }
        "merge" => {
            let ours = current_branch.unwrap_or_else(|| "HEAD".to_string());
            let theirs = extract_merge_source(op.message.as_deref())
                .or_else(|| read_git_file("MERGE_HEAD").map(|s| short_oid(&s)))
                .unwrap_or_else(|| "Incoming".to_string());
            (ours, theirs, "Base".to_string())
        }
        "cherry-pick" => {
            let ours = current_branch.unwrap_or_else(|| "HEAD".to_string());
            let theirs = read_git_file("CHERRY_PICK_HEAD")
                .map(|s| format!("cherry-pick {}", short_oid(&s)))
                .unwrap_or_else(|| "cherry-pick".to_string());
            (ours, theirs, "Base".to_string())
        }
        "revert" => {
            let ours = current_branch.unwrap_or_else(|| "HEAD".to_string());
            let theirs = read_git_file("REVERT_HEAD")
                .map(|s| format!("revert {}", short_oid(&s)))
                .unwrap_or_else(|| "revert".to_string());
            (ours, theirs, "Base".to_string())
        }
        _ => {
            let ours = current_branch.unwrap_or_else(|| "HEAD".to_string());
            (ours, "Incoming".to_string(), "Base".to_string())
        }
    }
}

pub async fn get_conflict_content(
    runner: &GitRunner,
    repo_path: &Path,
    file_path: &str,
) -> AppResult<ConflictContent> {
    // Detect conflict code via `git status --porcelain=v2 -z -- <path>`
    let st_out = runner
        .run_args(
            repo_path,
            vec![
                "status".into(),
                "--porcelain=v2".into(),
                "-z".into(),
                "--".into(),
                file_path.into(),
            ],
        )
        .await?;
    let st = crate::git::parse::parse_status_v2_z(&st_out.stdout);
    let conflict_code = st
        .conflicted
        .first()
        .and_then(|c| c.conflict_code.clone())
        .unwrap_or_else(|| "UU".into());

    // Read stage blobs :1: (base), :2: (ours), :3: (theirs)
    let read_stage = |stage: u8| {
        let runner = runner.clone();
        let repo_path = repo_path.to_path_buf();
        let spec = format!(":{stage}:{file_path}");
        async move {
            let out = runner
                .run(RunOptions {
                    cwd: Some(&repo_path),
                    args: vec!["show".into(), spec],
                    allow_nonzero: true,
                    non_interactive: true,
                    ..Default::default()
                })
                .await;
            match out {
                Ok(o) if o.code == 0 => {
                    let bin = o.stdout.iter().take(4096).any(|b| *b == 0);
                    (true, bin, String::from_utf8_lossy(&o.stdout).to_string())
                }
                _ => (false, false, String::new()),
            }
        }
    };

    let (has_base, b_bin, base) = read_stage(1).await;
    let (has_ours, o_bin, ours) = read_stage(2).await;
    let (has_theirs, t_bin, theirs) = read_stage(3).await;
    let (ours_label, theirs_label, base_label) = resolve_conflict_labels(runner, repo_path).await;

    let full_path = repo_path.join(file_path);
    let working_bytes = std::fs::read(&full_path).unwrap_or_default();
    let w_bin = working_bytes.iter().take(4096).any(|b| *b == 0);
    let working = String::from_utf8_lossy(&working_bytes).to_string();

    Ok(ConflictContent {
        path: file_path.to_string(),
        conflict_code,
        has_base,
        has_ours,
        has_theirs,
        base,
        ours,
        theirs,
        working,
        is_binary: b_bin || o_bin || t_bin || w_bin,
        ours_label,
        theirs_label,
        base_label,
    })
}

pub async fn resolve_conflict(
    runner: &GitRunner,
    repo_path: &Path,
    file_path: &str,
    content: Option<&str>,
    delete_file: bool,
) -> AppResult<()> {
    let full = repo_path.join(file_path);
    if delete_file {
        runner
            .run_args(repo_path, vec!["rm".into(), "--force".into(), "--".into(), file_path.into()])
            .await?;
        return Ok(());
    }

    if let Some(text) = content {
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&full, text.as_bytes())?;
    }

    runner
        .run_args(repo_path, vec!["add".into(), "--".into(), file_path.into()])
        .await?;
    Ok(())
}

pub async fn run_operation_action(
    runner: &GitRunner,
    repo_path: &Path,
    kind: &str,   // "merge" | "rebase" | "cherry-pick" | "revert"
    action: &str, // "continue" | "skip" | "abort"
) -> AppResult<String> {
    let sub = match kind {
        "merge" | "rebase" | "cherry-pick" | "revert" => kind,
        _ => return Err(AppError::InvalidInput(format!("Unsupported operation kind: {kind}"))),
    };
    let flag = match action {
        "continue" => "--continue",
        "skip" => "--skip",
        "abort" => "--abort",
        _ => return Err(AppError::InvalidInput(format!("Unsupported action: {action}"))),
    };

    let mut env = std::collections::HashMap::new();
    // Prevent git from launching blocking terminal editors during --continue
    env.insert("GIT_EDITOR".into(), "true".into());

    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec![sub.into(), flag.into()],
            env,
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await?;

    let combined = format!("{}\n{}", out.stdout_str(), out.stderr).trim().to_string();
    if out.code != 0 && !combined.contains("CONFLICT") {
        return Err(AppError::GitCommand {
            code: out.code,
            stderr: combined,
        });
    }
    Ok(combined)
}

pub async fn open_external_mergetool(
    runner: &GitRunner,
    repo_path: &Path,
    file_path: &str,
) -> AppResult<()> {
    runner
        .run_args(
            repo_path,
            vec!["mergetool".into(), "--no-prompt".into(), "--".into(), file_path.into()],
        )
        .await?;
    Ok(())
}

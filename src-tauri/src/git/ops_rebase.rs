use crate::error::{AppError, AppResult};
use crate::git::ops_conflict::detect_operation_state;
use crate::git::parse::{parse_reflog_z, ReflogEntry};
use crate::git::runner::{GitRunner, RunOptions};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseStep {
    pub action: String, // "pick" | "reword" | "edit" | "squash" | "fixup" | "drop"
    pub oid: String,
    pub short_oid: String,
    pub summary: String,
    #[serde(default)]
    pub full_message: Option<String>,
    #[serde(default)]
    pub new_message: Option<String>,
}

/// Self-invoked CLI helper mode for `GIT_SEQUENCE_EDITOR`.
/// Called as: `gitman --git-seq-editor <git-todo-file>`
pub fn apply_sequence_plan_cli() {
    let Some(todo_path) = std::env::args().nth(2) else {
        std::process::exit(1);
    };
    let Ok(plan_path) = std::env::var("GITMAN_REBASE_PLAN") else {
        std::process::exit(1);
    };
    match std::fs::read_to_string(&plan_path) {
        Ok(content) => {
            if std::fs::write(&todo_path, content).is_err() {
                std::process::exit(1);
            }
        }
        Err(_) => std::process::exit(1),
    }
}

/// Self-invoked CLI helper mode for `GIT_EDITOR` (used during `reword` / `squash`).
/// Called as: `gitman --git-editor <msg-file>`
pub fn apply_editor_msg_cli() {
    let Some(msg_path) = std::env::args().nth(2) else {
        std::process::exit(1);
    };
    if let Ok(queue_path) = std::env::var("GITMAN_EDITOR_QUEUE") {
        if let Some(content) = consume_next_editor_message(Path::new(&queue_path)) {
            let normalized = format!("{}\n", content.replace("\r\n", "\n").trim_end_matches('\n'));
            let _ = std::fs::write(&msg_path, normalized);
        }
        return;
    }
    // Legacy single-message fallback
    let Ok(custom_msg_path) = std::env::var("GITMAN_EDITOR_MSG") else {
        return;
    };
    let Ok(content) = std::fs::read_to_string(&custom_msg_path) else {
        return;
    };
    if !content.trim().is_empty() {
        let _ = std::fs::write(&msg_path, content);
    }
}

/// Build the ordered queue of messages corresponding to each `GIT_EDITOR` invocation
/// Git will perform during `git rebase -i` for the given steps.
pub fn build_editor_message_queue(steps: &[RebaseStep]) -> Vec<Option<String>> {
    let kept: Vec<&RebaseStep> = steps.iter().filter(|s| s.action != "drop").collect();
    let mut queue: Vec<Option<String>> = Vec::new();
    let mut i = 0usize;

    while i < kept.len() {
        let base = kept[i];
        if base.action == "reword" {
            let msg = base
                .new_message
                .as_ref()
                .map(|m| m.replace("\r\n", "\n"))
                .filter(|m| !m.trim().is_empty());
            queue.push(msg);
        }

        // Check if this base commit is followed by one or more squash/fixup commits
        let mut j = i + 1;
        let mut has_squash = false;
        let mut squash_custom_msg: Option<String> = None;
        while j < kept.len() && (kept[j].action == "squash" || kept[j].action == "fixup") {
            if kept[j].action == "squash" {
                has_squash = true;
                if let Some(m) = kept[j]
                    .new_message
                    .as_ref()
                    .map(|s| s.replace("\r\n", "\n"))
                    .filter(|s| !s.trim().is_empty())
                {
                    squash_custom_msg = Some(m);
                }
            }
            j += 1;
        }
        if has_squash {
            // Git opens GIT_EDITOR once at the end of a squash/fixup group containing >= 1 squash
            queue.push(squash_custom_msg);
        }

        i = j;
    }

    queue
}

pub fn consume_next_editor_message(queue_path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(queue_path).ok()?;
    let mut queue: Vec<Option<String>> = serde_json::from_str(&raw).ok()?;
    if queue.is_empty() {
        return None;
    }
    let next = queue.remove(0);
    if let Ok(updated) = serde_json::to_string(&queue) {
        let _ = std::fs::write(queue_path, updated);
    }
    next.filter(|m| !m.trim().is_empty())
}

pub async fn get_rebase_commits(
    runner: &GitRunner,
    repo_path: &Path,
    onto_ref: &str,
) -> AppResult<Vec<RebaseStep>> {
    // List commits in `onto_ref..HEAD` in oldest-first order (matching git-rebase-todo)
    let range = format!("{onto_ref}..HEAD");
    let out = runner
        .run_args(
            repo_path,
            vec![
                "log".into(),
                "--reverse".into(),
                "-z".into(),
                "--format=%H%x1f%h%x1f%s%x1f%B".into(),
                range,
            ],
        )
        .await?;

    let mut steps = Vec::new();
    for rec in out.stdout.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let s = String::from_utf8_lossy(rec);
        let f: Vec<&str> = s.trim_start_matches('\n').splitn(4, '\x1f').collect();
        if f.len() >= 3 {
            let full_message = f
                .get(3)
                .map(|b| b.replace("\r\n", "\n").trim_end_matches('\n').to_string())
                .filter(|b| !b.is_empty())
                .unwrap_or_else(|| f[2].to_string());
            steps.push(RebaseStep {
                action: "pick".into(),
                oid: f[0].to_string(),
                short_oid: f[1].to_string(),
                summary: f[2].to_string(),
                full_message: Some(full_message),
                new_message: None,
            });
        }
    }
    Ok(steps)
}

pub fn build_rebase_todo(steps: &[RebaseStep]) -> AppResult<String> {
    if steps.is_empty() {
        return Err(AppError::InvalidInput("Rebase plan is empty".into()));
    }
    let first_non_drop = steps.iter().find(|s| s.action != "drop");
    if let Some(first) = first_non_drop {
        if first.action == "squash" || first.action == "fixup" {
            return Err(AppError::InvalidInput(
                "The first kept commit cannot be 'squash' or 'fixup'.".into(),
            ));
        }
    }

    let mut todo = String::new();
    for step in steps {
        let valid_action = match step.action.as_str() {
            "pick" | "reword" | "edit" | "squash" | "fixup" | "drop" => step.action.as_str(),
            other => {
                return Err(AppError::InvalidInput(format!(
                    "Invalid rebase action: {other}"
                )));
            }
        };
        todo.push_str(&format!("{valid_action} {} {}\n", step.oid, step.summary));
    }
    Ok(todo)
}

pub async fn execute_interactive_rebase(
    runner: &GitRunner,
    repo_path: &Path,
    onto_ref: &str,
    steps: &[RebaseStep],
) -> AppResult<String> {
    let todo_content = build_rebase_todo(steps)?;
    let exe_path = std::env::current_exe()
        .map_err(|e| AppError::Repo(format!("Cannot resolve helper executable: {e}")))?;

    let tmp_dir = std::env::temp_dir().join("gitman-rebase");
    std::fs::create_dir_all(&tmp_dir)?;
    let unique_suffix = format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let plan_file = tmp_dir.join(format!("plan-{unique_suffix}.txt"));
    std::fs::write(&plan_file, &todo_content)?;

    // Build shell-safe editor invocation without using bash
    let exe_quoted = quote_git_editor_path(&exe_path);
    let seq_editor = format!("{exe_quoted} --git-seq-editor");
    let msg_editor = format!("{exe_quoted} --git-editor");

    let mut env = HashMap::new();
    env.insert("GIT_SEQUENCE_EDITOR".into(), seq_editor);
    env.insert("GIT_EDITOR".into(), msg_editor);
    env.insert(
        "GITMAN_REBASE_PLAN".into(),
        plan_file.to_string_lossy().to_string(),
    );

    // Ordered queue of custom commit messages supporting multiple reword & squash steps
    let queue_file = tmp_dir.join(format!("queue-{unique_suffix}.json"));
    let msg_queue = build_editor_message_queue(steps);
    if !msg_queue.is_empty() {
        let json = serde_json::to_string(&msg_queue)?;
        std::fs::write(&queue_file, json)?;
        env.insert(
            "GITMAN_EDITOR_QUEUE".into(),
            queue_file.to_string_lossy().to_string(),
        );
    }

    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["rebase".into(), "-i".into(), onto_ref.into()],
            env,
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await;

    let _ = std::fs::remove_file(&plan_file);
    let _ = std::fs::remove_file(&queue_file);

    let o = out?;
    let combined = format!("{}\n{}", o.stdout_str(), o.stderr).trim().to_string();
    if o.code != 0 && !combined.contains("CONFLICT") && !combined.contains("Stopped at") {
        return Err(AppError::GitCommand {
            code: o.code,
            stderr: combined,
        });
    }
    Ok(combined)
}

fn quote_git_editor_path(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/");
    format!("\"{s}\"")
}

pub async fn rebase_onto(
    runner: &GitRunner,
    repo_path: &Path,
    upstream: &str,
) -> AppResult<String> {
    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["rebase".into(), upstream.into()],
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

pub async fn cherry_pick(
    runner: &GitRunner,
    repo_path: &Path,
    oids: &[String],
    no_commit: bool,
    record_origin: bool,
) -> AppResult<String> {
    if oids.is_empty() {
        return Ok(String::new());
    }
    let mut args = vec!["cherry-pick".into()];
    if no_commit {
        args.push("--no-commit".into());
    }
    if record_origin {
        args.push("-x".into());
    }
    args.extend(oids.iter().cloned());

    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args,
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

pub async fn revert_commit(
    runner: &GitRunner,
    repo_path: &Path,
    oid: &str,
    no_commit: bool,
) -> AppResult<String> {
    let mut args = vec!["revert".into(), "--no-edit".into()];
    if no_commit {
        args.push("--no-commit".into());
    }
    args.push(oid.into());

    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args,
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

pub async fn reset_to(
    runner: &GitRunner,
    repo_path: &Path,
    target: &str,
    mode: &str, // "soft" | "mixed" | "hard"
) -> AppResult<()> {
    let flag = match mode {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        _ => return Err(AppError::InvalidInput(format!("Invalid reset mode: {mode}"))),
    };
    runner
        .run_args(repo_path, vec!["reset".into(), flag.into(), target.into()])
        .await?;
    Ok(())
}

pub async fn get_reflog(
    runner: &GitRunner,
    repo_path: &Path,
    target_ref: Option<&str>,
    limit: usize,
) -> AppResult<Vec<ReflogEntry>> {
    let mut args = vec![
        "reflog".into(),
        "show".into(),
        "-z".into(),
        format!("-n{}", limit.clamp(1, 1000)),
        "--format=%gd%x1f%H%x1f%h%x1f%gs%x1f%an%x1f%at".into(),
    ];
    if let Some(r) = target_ref.filter(|s| !s.trim().is_empty()) {
        args.push(r.into());
    }
    let out = runner.run_args(repo_path, args).await?;
    Ok(parse_reflog_z(&out.stdout))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditCommitMessageInfo {
    pub oid: String,
    pub short_oid: String,
    pub summary: String,
    pub body: String,
    pub full_message: String,
    pub author_name: String,
    pub author_time: i64,
    pub is_head: bool,
    pub can_edit: bool,
    pub reason: Option<String>,
    pub descendant_count: usize,
    pub pushed_remotes: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RewordCommitResult {
    pub old_oid: String,
    pub new_oid: String,
    pub new_head_oid: String,
    pub rewritten_count: usize,
}

fn validate_commit_oid(oid: &str) -> AppResult<&str> {
    let trimmed = oid.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Commit hash cannot be empty.".into()));
    }
    if trimmed.starts_with('-')
        || trimmed.contains("..")
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(AppError::InvalidInput(format!(
            "Invalid commit reference: '{trimmed}'"
        )));
    }
    Ok(trimmed)
}

pub fn split_commit_message(raw: &str) -> (String, String) {
    let normalized = raw.replace("\r\n", "\n");
    let trimmed = normalized.trim_end_matches('\n');
    match trimmed.split_once('\n') {
        Some((first, rest)) => {
            let body = rest.trim_start_matches('\n').trim_end_matches('\n').to_string();
            (first.to_string(), body)
        }
        None => (trimmed.to_string(), String::new()),
    }
}

fn normalize_commit_message(message: &str) -> AppResult<String> {
    let normalized = message.replace("\r\n", "\n");
    let trimmed = normalized.trim_end_matches('\n');
    if trimmed.trim().is_empty() {
        return Err(AppError::InvalidInput(
            "Commit message cannot be empty.".into(),
        ));
    }
    Ok(format!("{trimmed}\n"))
}

async fn is_ancestor(runner: &GitRunner, repo_path: &Path, ancestor: &str, descendant: &str) -> AppResult<bool> {
    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec![
                "merge-base".into(),
                "--is-ancestor".into(),
                ancestor.into(),
                descendant.into(),
            ],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await?;
    Ok(out.code == 0)
}

pub async fn inspect_edit_commit_message(
    runner: &GitRunner,
    repo_path: &Path,
    oid: &str,
) -> AppResult<EditCommitMessageInfo> {
    let valid_oid = validate_commit_oid(oid)?;
    let target_spec = format!("{valid_oid}^{{commit}}");

    let meta_out = runner
        .run_args(
            repo_path,
            vec![
                "log".into(),
                "-1".into(),
                "-z".into(),
                "--format=%H%x1f%h%x1f%an%x1f%at%x1f%B".into(),
                target_spec,
            ],
        )
        .await?;
    let raw = meta_out.stdout_str();
    let rec = raw.trim_end_matches('\0');
    let fields: Vec<&str> = rec.splitn(5, '\x1f').collect();
    if fields.len() < 5 {
        return Err(AppError::Repo(format!("Cannot inspect commit '{valid_oid}'")));
    }

    let resolved_oid = fields[0].to_string();
    let short_oid = fields[1].to_string();
    let author_name = fields[2].to_string();
    let author_time = fields[3].parse::<i64>().unwrap_or(0);
    let full_message = fields[4].replace("\r\n", "\n").trim_end_matches('\n').to_string();
    let (summary, body) = split_commit_message(&full_message);

    let op = detect_operation_state(repo_path);
    let head_res = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["rev-parse".into(), "--verify".into(), "HEAD".into()],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await?;

    let head_oid = if head_res.code == 0 {
        Some(head_res.stdout_str().trim().to_string())
    } else {
        None
    };

    let is_head = head_oid.as_deref() == Some(resolved_oid.as_str());
    let mut can_edit = false;
    let mut reason: Option<String> = None;
    let mut descendant_count = 0usize;

    if op.kind != "none" {
        reason = Some("operation_in_progress".into());
    } else if let Some(ref h) = head_oid {
        if is_head {
            can_edit = true;
        } else if is_ancestor(runner, repo_path, &resolved_oid, h).await? {
            can_edit = true;
            let count_out = runner
                .run_args(
                    repo_path,
                    vec![
                        "rev-list".into(),
                        "--ancestry-path".into(),
                        "--count".into(),
                        format!("{resolved_oid}..{h}"),
                    ],
                )
                .await?;
            descendant_count = count_out.stdout_str().trim().parse().unwrap_or(0);
        } else {
            reason = Some("not_ancestor_of_head".into());
        }
    } else {
        reason = Some("not_ancestor_of_head".into());
    }

    // Check if any remote-tracking branch already contains this commit
    let mut pushed_remotes = Vec::new();
    if let Ok(rem_out) = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec![
                "branch".into(),
                "-r".into(),
                "--contains".into(),
                resolved_oid.clone(),
                "--format=%(refname:short)".into(),
            ],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await
    {
        if rem_out.code == 0 {
            for line in rem_out.stdout_str().lines() {
                let name = line.trim();
                if !name.is_empty()
                    && !name.ends_with("/HEAD")
                    && !pushed_remotes.iter().any(|x| x == name)
                {
                    pushed_remotes.push(name.to_string());
                    if pushed_remotes.len() >= 5 {
                        break;
                    }
                }
            }
        }
    }

    Ok(EditCommitMessageInfo {
        oid: resolved_oid,
        short_oid,
        summary,
        body,
        full_message,
        author_name,
        author_time,
        is_head,
        can_edit,
        reason,
        descendant_count,
        pushed_remotes,
    })
}

pub async fn reword_commit(
    runner: &GitRunner,
    repo_path: &Path,
    oid: &str,
    message: &str,
) -> AppResult<RewordCommitResult> {
    let valid_oid = validate_commit_oid(oid)?;
    let normalized_msg = normalize_commit_message(message)?;

    let op = detect_operation_state(repo_path);
    if op.kind != "none" {
        return Err(AppError::Conflict(format!(
            "Cannot edit commit message while {} is in progress.",
            op.kind
        )));
    }

    let target_oid = runner
        .run_args(
            repo_path,
            vec!["rev-parse".into(), "--verify".into(), format!("{valid_oid}^{{commit}}")],
        )
        .await?
        .stdout_str()
        .trim()
        .to_string();

    let head_oid = runner
        .run_args(
            repo_path,
            vec!["rev-parse".into(), "--verify".into(), "HEAD".into()],
        )
        .await?
        .stdout_str()
        .trim()
        .to_string();

    if target_oid != head_oid && !is_ancestor(runner, repo_path, &target_oid, &head_oid).await? {
        return Err(AppError::InvalidInput(
            "Only commits in the current HEAD history can be edited. Please checkout the target branch first.".into(),
        ));
    }

    // Check if commit GPG signing is enabled
    let gpg_sign = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["config".into(), "--bool".into(), "commit.gpgsign".into()],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await
        .map(|o| o.code == 0 && o.stdout_str().trim() == "true")
        .unwrap_or(false);

    // Collect target commit followed by all descendants on the ancestry path to HEAD (parents before children)
    let mut commits_to_rewrite = vec![target_oid.clone()];
    if target_oid != head_oid {
        let rev_out = runner
            .run_args(
                repo_path,
                vec![
                    "rev-list".into(),
                    "--ancestry-path".into(),
                    "--topo-order".into(),
                    "--reverse".into(),
                    format!("{target_oid}..{head_oid}"),
                ],
            )
            .await?;
        for line in rev_out.stdout_str().lines() {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                commits_to_rewrite.push(trimmed.to_string());
            }
        }
    }

    let mut oid_map: HashMap<String, String> = HashMap::with_capacity(commits_to_rewrite.len());

    for cur_oid in &commits_to_rewrite {
        let show_out = runner
            .run_args(
                repo_path,
                vec![
                    "log".into(),
                    "-1".into(),
                    "-z".into(),
                    "--date=raw".into(),
                    "--format=%T%x1f%P%x1f%an%x1f%ae%x1f%ad%x1f%B".into(),
                    cur_oid.clone(),
                ],
            )
            .await?;
        let raw = show_out.stdout_str();
        let rec = raw.trim_end_matches('\0');
        let f: Vec<&str> = rec.splitn(6, '\x1f').collect();
        if f.len() < 6 {
            return Err(AppError::Repo(format!(
                "Failed to read metadata for commit {cur_oid}"
            )));
        }

        let tree_oid = f[0];
        let parents: Vec<&str> = f[1].split_whitespace().collect();
        let author_name = f[2];
        let author_email = f[3];
        let author_date = f[4];
        let orig_msg = f[5];

        // If target message is identical to original, avoid rewriting history needlessly
        if cur_oid == &target_oid && orig_msg.replace("\r\n", "\n") == normalized_msg {
            return Ok(RewordCommitResult {
                old_oid: target_oid.clone(),
                new_oid: target_oid,
                new_head_oid: head_oid,
                rewritten_count: 0,
            });
        }

        let mut args = vec!["commit-tree".into(), tree_oid.to_string()];
        for p in parents {
            let mapped = oid_map.get(p).map(String::as_str).unwrap_or(p);
            args.push("-p".into());
            args.push(mapped.to_string());
        }
        if gpg_sign {
            args.push("-S".into());
        }

        let mut env = HashMap::new();
        env.insert("GIT_AUTHOR_NAME".into(), author_name.to_string());
        env.insert("GIT_AUTHOR_EMAIL".into(), author_email.to_string());
        env.insert("GIT_AUTHOR_DATE".into(), author_date.to_string());

        let msg_bytes = if cur_oid == &target_oid {
            normalized_msg.as_bytes().to_vec()
        } else {
            orig_msg.as_bytes().to_vec()
        };

        let created = runner
            .run(RunOptions {
                cwd: Some(repo_path),
                args,
                stdin_bytes: Some(msg_bytes),
                env,
                non_interactive: true,
                ..Default::default()
            })
            .await?;

        let new_oid = created.stdout_str().trim().to_string();
        if new_oid.is_empty() {
            return Err(AppError::Repo(format!(
                "git commit-tree returned empty hash for {cur_oid}"
            )));
        }
        oid_map.insert(cur_oid.clone(), new_oid);
    }

    let new_target_oid = oid_map
        .get(&target_oid)
        .cloned()
        .ok_or_else(|| AppError::Repo("Missing rewritten target commit hash".into()))?;
    let new_head_oid = oid_map
        .get(&head_oid)
        .cloned()
        .ok_or_else(|| AppError::Repo("Missing rewritten HEAD commit hash".into()))?;

    let first_line: String = normalized_msg
        .lines()
        .next()
        .unwrap_or("")
        .chars()
        .take(120)
        .collect();
    let reflog_msg = format!("reword: {first_line}");

    // Atomically update HEAD (dereferences symbolic HEAD to current branch, or updates detached HEAD)
    runner
        .run_args(
            repo_path,
            vec![
                "update-ref".into(),
                "-m".into(),
                reflog_msg,
                "HEAD".into(),
                new_head_oid.clone(),
                head_oid,
            ],
        )
        .await?;

    Ok(RewordCommitResult {
        old_oid: target_oid,
        new_oid: new_target_oid,
        new_head_oid,
        rewritten_count: commits_to_rewrite.len(),
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SquashCommitsResult {
    pub new_oid: String,
    pub new_head_oid: String,
    pub squashed_count: usize,
    pub rewritten_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DropCommitsResult {
    pub dropped_count: usize,
    pub had_conflict: bool,
    pub message: String,
}

async fn resolve_commit_oid(runner: &GitRunner, repo_path: &Path, oid: &str) -> AppResult<String> {
    let valid = validate_commit_oid(oid)?;
    let out = runner
        .run_args(
            repo_path,
            vec![
                "rev-parse".into(),
                "--verify".into(),
                format!("{valid}^{{commit}}"),
            ],
        )
        .await?;
    Ok(out.stdout_str().trim().to_string())
}

async fn read_gpg_sign_enabled(runner: &GitRunner, repo_path: &Path) -> bool {
    runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["config".into(), "--bool".into(), "commit.gpgsign".into()],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await
        .map(|o| o.code == 0 && o.stdout_str().trim() == "true")
        .unwrap_or(false)
}

async fn read_commit_raw_meta(
    runner: &GitRunner,
    repo_path: &Path,
    oid: &str,
) -> AppResult<(String, Vec<String>, String, String, String, String)> {
    let show_out = runner
        .run_args(
            repo_path,
            vec![
                "log".into(),
                "-1".into(),
                "-z".into(),
                "--date=raw".into(),
                "--format=%T%x1f%P%x1f%an%x1f%ae%x1f%ad%x1f%B".into(),
                oid.to_string(),
            ],
        )
        .await?;
    let raw = show_out.stdout_str();
    let rec = raw.trim_end_matches('\0');
    let f: Vec<&str> = rec.splitn(6, '\x1f').collect();
    if f.len() < 6 {
        return Err(AppError::Repo(format!(
            "Failed to read metadata for commit {oid}"
        )));
    }
    let tree_oid = f[0].to_string();
    let parents: Vec<String> = f[1].split_whitespace().map(|s| s.to_string()).collect();
    let author_name = f[2].to_string();
    let author_email = f[3].to_string();
    let author_date = f[4].to_string();
    let orig_msg = f[5].to_string();
    Ok((
        tree_oid,
        parents,
        author_name,
        author_email,
        author_date,
        orig_msg,
    ))
}

pub async fn squash_commits(
    runner: &GitRunner,
    repo_path: &Path,
    oids: &[String],
    message: &str,
) -> AppResult<SquashCommitsResult> {
    if oids.len() < 2 {
        return Err(AppError::InvalidInput(
            "Select at least 2 commits to squash.".into(),
        ));
    }
    let normalized_msg = normalize_commit_message(message)?;

    let op = detect_operation_state(repo_path);
    if op.kind != "none" {
        return Err(AppError::Conflict(format!(
            "Cannot squash commits while {} is in progress.",
            op.kind
        )));
    }

    let head_oid = resolve_commit_oid(runner, repo_path, "HEAD").await?;

    let mut selected_set: HashSet<String> = HashSet::with_capacity(oids.len());
    for raw in oids {
        let resolved = resolve_commit_oid(runner, repo_path, raw).await?;
        if resolved != head_oid && !is_ancestor(runner, repo_path, &resolved, &head_oid).await? {
            return Err(AppError::InvalidInput(
                "All commits to squash must belong to the current HEAD history.".into(),
            ));
        }
        selected_set.insert(resolved);
    }
    if selected_set.len() < 2 {
        return Err(AppError::InvalidInput(
            "Select at least 2 distinct commits to squash.".into(),
        ));
    }

    // Verify selected commits form a contiguous non-merge linear sequence C_1 -> ... -> C_k
    let mut parent_of: HashMap<String, Option<String>> = HashMap::with_capacity(selected_set.len());
    let mut child_of: HashMap<String, String> = HashMap::with_capacity(selected_set.len());

    for oid in &selected_set {
        let out = runner
            .run_args(
                repo_path,
                vec!["log".into(), "-1".into(), "--format=%P".into(), oid.clone()],
            )
            .await?;
        let parents: Vec<String> = out
            .stdout_str()
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
        if parents.len() > 1 {
            return Err(AppError::InvalidInput(
                "Cannot directly squash merge commits. Please use Interactive Rebase.".into(),
            ));
        }
        let sole_parent = parents.into_iter().next();
        if let Some(ref p) = sole_parent {
            if selected_set.contains(p) {
                if child_of.insert(p.clone(), oid.clone()).is_some() {
                    return Err(AppError::InvalidInput(
                        "Selected commits must form a contiguous linear sequence.".into(),
                    ));
                }
            }
        }
        parent_of.insert(oid.clone(), sole_parent);
    }

    let starts: Vec<String> = selected_set
        .iter()
        .filter(|oid| match parent_of.get(*oid) {
            Some(Some(p)) => !selected_set.contains(p),
            _ => true,
        })
        .cloned()
        .collect();

    if starts.len() != 1 {
        return Err(AppError::InvalidInput(
            "Selected commits must be contiguous to squash directly. Use Interactive Rebase to reorder non-contiguous commits.".into(),
        ));
    }

    let mut chain = Vec::with_capacity(selected_set.len());
    let mut cur = starts[0].clone();
    loop {
        chain.push(cur.clone());
        match child_of.get(&cur) {
            Some(next) => cur = next.clone(),
            None => break,
        }
    }
    if chain.len() != selected_set.len() {
        return Err(AppError::InvalidInput(
            "Selected commits must be contiguous to squash directly.".into(),
        ));
    }

    let oldest = &chain[0];
    let newest = &chain[chain.len() - 1];

    let (_, oldest_parents, author_name, author_email, author_date, _) =
        read_commit_raw_meta(runner, repo_path, oldest).await?;
    let (newest_tree, _, _, _, _, _) = read_commit_raw_meta(runner, repo_path, newest).await?;
    let gpg_sign = read_gpg_sign_enabled(runner, repo_path).await;

    // Create the single squashed commit using newest's tree, oldest's parent(s) & author, and new message
    let mut squash_args = vec!["commit-tree".into(), newest_tree];
    for p in &oldest_parents {
        squash_args.push("-p".into());
        squash_args.push(p.clone());
    }
    if gpg_sign {
        squash_args.push("-S".into());
    }
    let mut env = HashMap::new();
    env.insert("GIT_AUTHOR_NAME".into(), author_name);
    env.insert("GIT_AUTHOR_EMAIL".into(), author_email);
    env.insert("GIT_AUTHOR_DATE".into(), author_date);

    let created = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: squash_args,
            stdin_bytes: Some(normalized_msg.as_bytes().to_vec()),
            env,
            non_interactive: true,
            ..Default::default()
        })
        .await?;
    let squashed_oid = created.stdout_str().trim().to_string();
    if squashed_oid.is_empty() {
        return Err(AppError::Repo(
            "git commit-tree returned empty hash during squash".into(),
        ));
    }

    let mut oid_map: HashMap<String, String> = HashMap::new();
    oid_map.insert(newest.clone(), squashed_oid.clone());

    let mut rewritten_count = 1usize;
    if newest != &head_oid {
        let rev_out = runner
            .run_args(
                repo_path,
                vec![
                    "rev-list".into(),
                    "--ancestry-path".into(),
                    "--topo-order".into(),
                    "--reverse".into(),
                    format!("{newest}..{head_oid}"),
                ],
            )
            .await?;

        for line in rev_out.stdout_str().lines() {
            let desc_oid = line.trim();
            if desc_oid.is_empty() {
                continue;
            }
            let (tree_oid, parents, a_name, a_email, a_date, orig_msg) =
                read_commit_raw_meta(runner, repo_path, desc_oid).await?;

            let mut args = vec!["commit-tree".into(), tree_oid];
            for p in parents {
                let mapped = oid_map.get(&p).map(String::as_str).unwrap_or(&p);
                args.push("-p".into());
                args.push(mapped.to_string());
            }
            if gpg_sign {
                args.push("-S".into());
            }

            let mut desc_env = HashMap::new();
            desc_env.insert("GIT_AUTHOR_NAME".into(), a_name);
            desc_env.insert("GIT_AUTHOR_EMAIL".into(), a_email);
            desc_env.insert("GIT_AUTHOR_DATE".into(), a_date);

            let desc_created = runner
                .run(RunOptions {
                    cwd: Some(repo_path),
                    args,
                    stdin_bytes: Some(orig_msg.as_bytes().to_vec()),
                    env: desc_env,
                    non_interactive: true,
                    ..Default::default()
                })
                .await?;
            let new_desc_oid = desc_created.stdout_str().trim().to_string();
            oid_map.insert(desc_oid.to_string(), new_desc_oid);
            rewritten_count += 1;
        }
    }

    let new_head_oid = oid_map
        .get(&head_oid)
        .cloned()
        .ok_or_else(|| AppError::Repo("Missing rewritten HEAD hash after squash".into()))?;

    let first_line: String = normalized_msg
        .lines()
        .next()
        .unwrap_or("")
        .chars()
        .take(120)
        .collect();
    let reflog_msg = format!("squash ({}): {first_line}", chain.len());

    runner
        .run_args(
            repo_path,
            vec![
                "update-ref".into(),
                "-m".into(),
                reflog_msg,
                "HEAD".into(),
                new_head_oid.clone(),
                head_oid,
            ],
        )
        .await?;

    Ok(SquashCommitsResult {
        new_oid: squashed_oid,
        new_head_oid,
        squashed_count: chain.len(),
        rewritten_count,
    })
}

pub async fn drop_commits(
    runner: &GitRunner,
    repo_path: &Path,
    oids: &[String],
) -> AppResult<DropCommitsResult> {
    if oids.is_empty() {
        return Err(AppError::InvalidInput(
            "Select at least 1 commit to drop.".into(),
        ));
    }

    let op = detect_operation_state(repo_path);
    if op.kind != "none" {
        return Err(AppError::Conflict(format!(
            "Cannot drop commits while {} is in progress.",
            op.kind
        )));
    }

    // Require clean tracked working tree & index to protect uncommitted edits
    let status_out = runner
        .run_args(
            repo_path,
            vec![
                "status".into(),
                "--porcelain".into(),
                "--untracked-files=no".into(),
            ],
        )
        .await?;
    if !status_out.stdout_str().trim().is_empty() {
        return Err(AppError::Conflict(
            "Working tree has uncommitted changes. Please commit or stash them before dropping commits.".into(),
        ));
    }

    let head_oid = resolve_commit_oid(runner, repo_path, "HEAD").await?;
    let mut drop_set: HashSet<String> = HashSet::with_capacity(oids.len());
    for raw in oids {
        let resolved = resolve_commit_oid(runner, repo_path, raw).await?;
        if resolved != head_oid && !is_ancestor(runner, repo_path, &resolved, &head_oid).await? {
            return Err(AppError::InvalidInput(
                "Only commits in the current HEAD history can be dropped.".into(),
            ));
        }
        drop_set.insert(resolved);
    }

    // Walk backwards from HEAD until all target commits are found; verify linear history
    let rev_out = runner
        .run_args(
            repo_path,
            vec!["rev-list".into(), "--parents".into(), "HEAD".into()],
        )
        .await?;

    let mut newest_to_oldest: Vec<(String, Vec<String>)> = Vec::new();
    let mut found_drops = 0usize;

    for line in rev_out.stdout_str().lines() {
        let mut parts = line.split_whitespace();
        let Some(oid) = parts.next() else { continue };
        let parents: Vec<String> = parts.map(|s| s.to_string()).collect();
        let oid_s = oid.to_string();
        if drop_set.contains(&oid_s) {
            found_drops += 1;
        }
        newest_to_oldest.push((oid_s, parents));
        if found_drops == drop_set.len() {
            break;
        }
    }

    if found_drops != drop_set.len() {
        return Err(AppError::InvalidInput(
            "Could not locate all selected commits in HEAD history.".into(),
        ));
    }

    for (_, parents) in &newest_to_oldest {
        if parents.len() > 1 {
            return Err(AppError::InvalidInput(
                "Cannot drop commits across merge commits directly. Please use Interactive Rebase.".into(),
            ));
        }
    }

    let oldest_dropped = newest_to_oldest.last().unwrap();
    if oldest_dropped.1.is_empty() {
        return Err(AppError::InvalidInput(
            "Cannot drop the initial root commit.".into(),
        ));
    }

    // Group dropped commits into contiguous runs ordered from newest to oldest
    // Each run is (run_newest_oid, run_oldest_parent_oid, count, touches_head)
    let mut runs: Vec<(String, String, usize, bool)> = Vec::new();
    let mut i = 0usize;
    while i < newest_to_oldest.len() {
        if !drop_set.contains(&newest_to_oldest[i].0) {
            i += 1;
            continue;
        }
        let touches_head = i == 0;
        let run_newest = newest_to_oldest[i].0.clone();
        let mut count = 0usize;
        let mut j = i;
        while j < newest_to_oldest.len() && drop_set.contains(&newest_to_oldest[j].0) {
            count += 1;
            j += 1;
        }
        let run_oldest_parent = newest_to_oldest[j - 1]
            .1
            .first()
            .cloned()
            .ok_or_else(|| AppError::InvalidInput("Cannot drop the initial root commit.".into()))?;
        runs.push((run_newest, run_oldest_parent, count, touches_head));
        i = j;
    }

    let mut dropped_so_far = 0usize;
    for (run_newest, run_oldest_parent, count, touches_head) in runs {
        if touches_head {
            // Safe: we verified clean tracked working tree & index above
            runner
                .run_args(
                    repo_path,
                    vec!["reset".into(), "--hard".into(), run_oldest_parent],
                )
                .await?;
            dropped_so_far += count;
        } else {
            let out = runner
                .run(RunOptions {
                    cwd: Some(repo_path),
                    args: vec![
                        "rebase".into(),
                        "--onto".into(),
                        run_oldest_parent,
                        run_newest,
                    ],
                    non_interactive: true,
                    allow_nonzero: true,
                    ..Default::default()
                })
                .await?;
            let combined = format!("{}\n{}", out.stdout_str(), out.stderr)
                .trim()
                .to_string();
            if out.code != 0 {
                if combined.contains("CONFLICT") || detect_operation_state(repo_path).kind != "none"
                {
                    return Ok(DropCommitsResult {
                        dropped_count: dropped_so_far,
                        had_conflict: true,
                        message: combined,
                    });
                }
                return Err(AppError::GitCommand {
                    code: out.code,
                    stderr: combined,
                });
            }
            dropped_so_far += count;
        }
    }

    Ok(DropCommitsResult {
        dropped_count: dropped_so_far,
        had_conflict: false,
        message: format!("Dropped {dropped_so_far} commit(s)"),
    })
}

pub async fn export_patch(
    runner: &GitRunner,
    repo_path: &Path,
    oids: &[String],
    output_path: &Path,
) -> AppResult<usize> {
    if oids.is_empty() {
        return Err(AppError::InvalidInput(
            "Select at least 1 commit to export as patch.".into(),
        ));
    }

    let mut resolved_oids = Vec::with_capacity(oids.len());
    for raw in oids {
        resolved_oids.push(resolve_commit_oid(runner, repo_path, raw).await?);
    }

    let mut combined = Vec::new();
    for oid in &resolved_oids {
        let out = runner
            .run_args(
                repo_path,
                vec![
                    "format-patch".into(),
                    "--stdout".into(),
                    "-1".into(),
                    oid.clone(),
                ],
            )
            .await?;
        if !combined.is_empty() && !combined.ends_with(b"\n") {
            combined.push(b'\n');
        }
        combined.extend_from_slice(&out.stdout);
    }

    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    std::fs::write(output_path, combined)?;
    Ok(resolved_oids.len())
}

pub async fn apply_patch(
    runner: &GitRunner,
    repo_path: &Path,
    patch_path: &Path,
    as_commits: bool,
) -> AppResult<String> {
    if !patch_path.is_file() {
        return Err(AppError::InvalidInput(format!(
            "Patch file not found: {}",
            patch_path.display()
        )));
    }

    let op = detect_operation_state(repo_path);
    if op.kind != "none" {
        return Err(AppError::Conflict(format!(
            "Cannot apply patch while {} is in progress.",
            op.kind
        )));
    }

    let patch_str = patch_path.to_string_lossy().to_string();
    let args = if as_commits {
        vec!["am".into(), "--3way".into(), patch_str]
    } else {
        vec!["apply".into(), "--3way".into(), patch_str]
    };

    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args,
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await?;

    let combined = format!("{}\n{}", out.stdout_str(), out.stderr)
        .trim()
        .to_string();
    if out.code != 0
        && !combined.contains("CONFLICT")
        && !combined.contains("with conflicts")
        && detect_operation_state(repo_path).kind == "none"
    {
        return Err(AppError::GitCommand {
            code: out.code,
            stderr: combined,
        });
    }
    Ok(combined)
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BisectState {
    pub active: bool,
    pub start_branch: Option<String>,
    pub current_oid: Option<String>,
    pub current_short_oid: Option<String>,
    pub current_summary: Option<String>,
    pub bad_oid: Option<String>,
    pub good_oids: Vec<String>,
    pub skip_oids: Vec<String>,
    pub remaining_commits: Option<usize>,
    pub remaining_steps: Option<usize>,
    pub culprit_oid: Option<String>,
    pub culprit_summary: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BisectActionResult {
    pub output: String,
    pub state: BisectState,
}

fn is_hex_oid(s: &str) -> bool {
    (7..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn extract_bisect_culprit_oid(output: &str) -> Option<String> {
    for line in output.lines() {
        let trimmed = line.trim();
        for suffix in [" is the first bad commit", " is the first 'bad' commit"] {
            if let Some(prefix) = trimmed.strip_suffix(suffix) {
                let oid = prefix.trim();
                if is_hex_oid(oid) {
                    return Some(oid.to_string());
                }
            }
        }
        // Fallback for BISECT_LOG style: "# first bad commit: [<oid>] <summary>"
        if let Some(rest) = trimmed
            .strip_prefix("# first bad commit: [")
            .or_else(|| trimmed.strip_prefix("# first 'bad' commit: ["))
        {
            if let Some((oid, _)) = rest.split_once(']') {
                let oid = oid.trim();
                if is_hex_oid(oid) {
                    return Some(oid.to_string());
                }
            }
        }
    }
    None
}

pub async fn get_bisect_state(
    runner: &GitRunner,
    repo_path: &Path,
) -> AppResult<BisectState> {
    let Ok(dirs) = crate::git::gix_reader::inspect_repo_dirs(repo_path) else {
        return Ok(BisectState::default());
    };
    let gd = dirs.git_dir;
    if !gd.join("BISECT_LOG").exists() && !gd.join("BISECT_START").exists() {
        return Ok(BisectState::default());
    }

    let start_branch = std::fs::read_to_string(gd.join("BISECT_START"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let head_info = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec![
                "log".into(),
                "-1".into(),
                "--format=%H%x1f%h%x1f%s".into(),
                "HEAD".into(),
            ],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await
        .ok()
        .filter(|o| o.code == 0)
        .map(|o| o.stdout_str());

    let (current_oid, current_short_oid, current_summary) = if let Some(raw) = head_info {
        let f: Vec<&str> = raw.trim_end_matches('\n').splitn(3, '\x1f').collect();
        if f.len() >= 3 {
            (
                Some(f[0].to_string()),
                Some(f[1].to_string()),
                Some(f[2].to_string()),
            )
        } else {
            (None, None, None)
        }
    } else {
        (None, None, None)
    };

    let mut bad_oid: Option<String> = None;
    let mut good_oids: Vec<String> = Vec::new();
    let mut skip_oids: Vec<String> = Vec::new();

    if let Ok(refs_out) = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec![
                "for-each-ref".into(),
                "--format=%(refname)%x1f%(objectname)".into(),
                "refs/bisect".into(),
            ],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await
    {
        if refs_out.code == 0 {
            for line in refs_out.stdout_str().lines() {
                let mut parts = line.splitn(2, '\x1f');
                let Some(raw_name) = parts.next() else { continue };
                let Some(oid) = parts.next() else { continue };
                let name = raw_name.trim().strip_prefix("refs/").unwrap_or(raw_name.trim());
                let oid_s = oid.trim().to_string();
                if name == "bisect/bad" || name == "bad" {
                    bad_oid = Some(oid_s);
                } else if name.starts_with("bisect/good-") || name.starts_with("good-") {
                    good_oids.push(oid_s);
                } else if name.starts_with("bisect/skip-") || name.starts_with("skip-") {
                    skip_oids.push(oid_s);
                }
            }
        }
    }

    if bad_oid.is_none() {
        if let Ok(bad_out) = runner
            .run(RunOptions {
                cwd: Some(repo_path),
                args: vec![
                    "rev-parse".into(),
                    "--verify".into(),
                    "--quiet".into(),
                    "refs/bisect/bad".into(),
                ],
                non_interactive: true,
                allow_nonzero: true,
                ..Default::default()
            })
            .await
        {
            if bad_out.code == 0 {
                let oid = bad_out.stdout_str().trim().to_string();
                if is_hex_oid(&oid) {
                    bad_oid = Some(oid);
                }
            }
        }
    }

    let mut remaining_commits = None;
    let mut remaining_steps = None;
    let mut culprit_oid = None;
    let mut culprit_summary = None;

    if let Some(ref bad) = bad_oid {
        if !good_oids.is_empty() {
            let mut count_args = vec!["rev-list".into(), "--count".into(), bad.clone(), "--not".into()];
            count_args.extend(good_oids.iter().cloned());
            if let Ok(cnt_out) = runner
                .run(RunOptions {
                    cwd: Some(repo_path),
                    args: count_args,
                    non_interactive: true,
                    allow_nonzero: true,
                    ..Default::default()
                })
                .await
            {
                if cnt_out.code == 0 {
                    if let Ok(total) = cnt_out.stdout_str().trim().parse::<usize>() {
                        let rem = total.saturating_sub(1); // excludes bad itself
                        remaining_commits = Some(rem);
                        let steps = if rem <= 1 {
                            0
                        } else {
                            (rem as f64).log2().ceil() as usize
                        };
                        remaining_steps = Some(steps);
                        // When rem == 0, bad itself is the sole remaining commit (culprit!)
                        if rem == 0 {
                            culprit_oid = Some(bad.clone());
                        }
                    }
                }
            }
        }
    }

    if culprit_oid.is_none() {
        if let Ok(log_text) = std::fs::read_to_string(gd.join("BISECT_LOG")) {
            culprit_oid = extract_bisect_culprit_oid(&log_text);
        }
    }

    if let Some(ref culprit) = culprit_oid {
        if let Ok(s_out) = runner
            .run_args(
                repo_path,
                vec!["log".into(), "-1".into(), "--format=%s".into(), culprit.clone()],
            )
            .await
        {
            culprit_summary = Some(s_out.stdout_str().trim().to_string());
        }
    }

    Ok(BisectState {
        active: true,
        start_branch,
        current_oid,
        current_short_oid,
        current_summary,
        bad_oid,
        good_oids,
        skip_oids,
        remaining_commits,
        remaining_steps,
        culprit_oid,
        culprit_summary,
    })
}

pub async fn bisect_action(
    runner: &GitRunner,
    repo_path: &Path,
    action: &str, // "start" | "good" | "bad" | "skip" | "reset"
    rev: Option<&str>,
) -> AppResult<BisectActionResult> {
    let valid_rev = match rev.map(str::trim).filter(|s| !s.is_empty()) {
        Some(r) => Some(validate_commit_oid(r)?.to_string()),
        None => None,
    };

    let op = detect_operation_state(repo_path);
    if op.kind != "none" && op.kind != "bisect" {
        return Err(AppError::Conflict(format!(
            "Cannot run bisect while {} is in progress.",
            op.kind
        )));
    }

    let already_active = op.kind == "bisect";

    match action {
        "start" => {
            if !already_active {
                runner
                    .run_args(repo_path, vec!["bisect".into(), "start".into()])
                    .await?;
            }
            let state = get_bisect_state(runner, repo_path).await?;
            Ok(BisectActionResult {
                output: "Bisect started".into(),
                state,
            })
        }
        "good" | "bad" | "skip" => {
            if !already_active {
                if action == "skip" {
                    return Err(AppError::InvalidInput(
                        "Bisect is not currently active.".into(),
                    ));
                }
                runner
                    .run_args(repo_path, vec!["bisect".into(), "start".into()])
                    .await?;
            }
            let mut args = vec!["bisect".into(), action.to_string()];
            if let Some(r) = valid_rev {
                args.push(r);
            }
            let out = runner.run_args(repo_path, args).await?;
            let combined = format!("{}\n{}", out.stdout_str(), out.stderr)
                .trim()
                .to_string();
            let mut state = get_bisect_state(runner, repo_path).await?;
            if let Some(culprit) = extract_bisect_culprit_oid(&combined) {
                state.culprit_oid = Some(culprit.clone());
                if let Ok(s_out) = runner
                    .run_args(
                        repo_path,
                        vec!["log".into(), "-1".into(), "--format=%s".into(), culprit],
                    )
                    .await
                {
                    state.culprit_summary = Some(s_out.stdout_str().trim().to_string());
                }
            }
            Ok(BisectActionResult {
                output: combined,
                state,
            })
        }
        "reset" => {
            let out = runner
                .run_args(repo_path, vec!["bisect".into(), "reset".into()])
                .await?;
            let combined = format!("{}\n{}", out.stdout_str(), out.stderr)
                .trim()
                .to_string();
            let state = get_bisect_state(runner, repo_path).await?;
            Ok(BisectActionResult {
                output: combined,
                state,
            })
        }
        other => Err(AppError::InvalidInput(format!(
            "Unsupported bisect action: '{other}'"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_rebase_plan() {
        let mk = |action: &str, oid: &str, summary: &str, msg: Option<&str>| RebaseStep {
            action: action.into(),
            oid: oid.into(),
            short_oid: oid.into(),
            summary: summary.into(),
            full_message: Some(summary.into()),
            new_message: msg.map(str::to_string),
        };

        let bad = vec![mk("squash", "111", "first", None)];
        assert!(build_rebase_todo(&bad).is_err());

        let good = vec![
            mk("pick", "111", "first", None),
            mk("fixup", "222", "fix typo", None),
        ];
        let todo = build_rebase_todo(&good).unwrap();
        assert!(todo.starts_with("pick 111 first\nfixup 222 fix typo\n"));
    }

    #[test]
    fn builds_and_consumes_multi_reword_editor_queue() {
        let mk = |action: &str, oid: &str, summary: &str, msg: Option<&str>| RebaseStep {
            action: action.into(),
            oid: oid.into(),
            short_oid: oid.into(),
            summary: summary.into(),
            full_message: Some(summary.into()),
            new_message: msg.map(str::to_string),
        };

        let steps = vec![
            mk("reword", "111", "c1", Some("first reword\n\nwith body")),
            mk("drop", "222", "c2", None),
            mk("reword", "333", "c3", Some("second reword")),
            mk("squash", "444", "c4", Some("combined 3+4\n\nline2")),
            mk("fixup", "555", "c5", None),
            mk("pick", "666", "c6", None),
            mk("squash", "777", "c7", None), // keep git default combined message
        ];

        let queue = build_editor_message_queue(&steps);
        assert_eq!(
            queue,
            vec![
                Some("first reword\n\nwith body".to_string()),
                Some("second reword".to_string()),
                Some("combined 3+4\n\nline2".to_string()),
                None,
            ]
        );

        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let qfile = std::env::temp_dir().join(format!("gitman-q-{nanos}.json"));
        std::fs::write(&qfile, serde_json::to_string(&queue).unwrap()).unwrap();

        assert_eq!(
            consume_next_editor_message(&qfile),
            Some("first reword\n\nwith body".to_string())
        );
        assert_eq!(
            consume_next_editor_message(&qfile),
            Some("second reword".to_string())
        );
        assert_eq!(
            consume_next_editor_message(&qfile),
            Some("combined 3+4\n\nline2".to_string())
        );
        assert_eq!(consume_next_editor_message(&qfile), None);
        assert_eq!(consume_next_editor_message(&qfile), None);

        let _ = std::fs::remove_file(&qfile);
    }

    #[test]
    fn splits_commit_message_cleanly() {
        assert_eq!(
            split_commit_message("feat: add reword\n"),
            ("feat: add reword".into(), String::new())
        );
        assert_eq!(
            split_commit_message("feat: add reword\n\nline 1\nline 2\n"),
            ("feat: add reword".into(), "line 1\nline 2".into())
        );
        assert_eq!(
            split_commit_message("subj\r\n\r\nbody\r\n"),
            ("subj".into(), "body".into())
        );
    }

    #[test]
    fn extracts_bisect_culprit_from_output_and_log() {
        let sha = "709eeaff9057f36ff36b62cd56ec224bab129964";
        assert_eq!(
            extract_bisect_culprit_oid(&format!("{sha} is the first bad commit\ncommit {sha}\n")),
            Some(sha.to_string())
        );
        assert_eq!(
            extract_bisect_culprit_oid(&format!("{sha} is the first 'bad' commit\r\n")),
            Some(sha.to_string())
        );
        assert_eq!(
            extract_bisect_culprit_oid(&format!(
                "git bisect start\n# first bad commit: [{sha}] introduce bug\n"
            )),
            Some(sha.to_string())
        );
        assert_eq!(extract_bisect_culprit_oid("Bisecting: 1 revision left"), None);
    }
}

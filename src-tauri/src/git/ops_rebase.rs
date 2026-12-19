use crate::error::{AppError, AppResult};
use crate::git::parse::{parse_reflog_z, ReflogEntry};
use crate::git::runner::{GitRunner, RunOptions};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseStep {
    pub action: String, // "pick" | "reword" | "edit" | "squash" | "fixup" | "drop"
    pub oid: String,
    pub short_oid: String,
    pub summary: String,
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
    let Ok(custom_msg_path) = std::env::var("GITMAN_EDITOR_MSG") else {
        // Keep existing message unchanged
        return;
    };
    let Ok(content) = std::fs::read_to_string(&custom_msg_path) else {
        return;
    };
    if !content.trim().is_empty() {
        let _ = std::fs::write(&msg_path, content);
    }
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
                "--format=%H%x1f%h%x1f%s".into(),
                range,
            ],
        )
        .await?;

    let mut steps = Vec::new();
    for rec in out.stdout.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let s = String::from_utf8_lossy(rec);
        let f: Vec<&str> = s.trim_start_matches('\n').split('\x1f').collect();
        if f.len() >= 3 {
            steps.push(RebaseStep {
                action: "pick".into(),
                oid: f[0].to_string(),
                short_oid: f[1].to_string(),
                summary: f[2].to_string(),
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
    let plan_file = tmp_dir.join(format!("plan-{}.txt", std::process::id()));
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

    // Optional single custom message for reword
    let msg_file = tmp_dir.join(format!("msg-{}.txt", std::process::id()));
    if let Some(reword_msg) = steps
        .iter()
        .find(|s| s.action == "reword")
        .and_then(|s| s.new_message.as_ref())
        .filter(|m| !m.trim().is_empty())
    {
        std::fs::write(&msg_file, reword_msg)?;
        env.insert(
            "GITMAN_EDITOR_MSG".into(),
            msg_file.to_string_lossy().to_string(),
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
    let _ = std::fs::remove_file(&msg_file);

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_rebase_plan() {
        let bad = vec![RebaseStep {
            action: "squash".into(),
            oid: "111".into(),
            short_oid: "111".into(),
            summary: "first".into(),
            new_message: None,
        }];
        assert!(build_rebase_todo(&bad).is_err());

        let good = vec![
            RebaseStep {
                action: "pick".into(),
                oid: "111".into(),
                short_oid: "111".into(),
                summary: "first".into(),
                new_message: None,
            },
            RebaseStep {
                action: "fixup".into(),
                oid: "222".into(),
                short_oid: "222".into(),
                summary: "fix typo".into(),
                new_message: None,
            },
        ];
        let todo = build_rebase_todo(&good).unwrap();
        assert!(todo.starts_with("pick 111 first\nfixup 222 fix typo\n"));
    }
}

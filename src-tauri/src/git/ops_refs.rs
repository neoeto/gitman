use crate::error::{AppError, AppResult};
use crate::git::auth::{
    approve_https_credentials, persist_repo_ssh_command, resolve_remote_url, AuthEnvGuard,
    GitAuthInput,
};
use crate::git::parse::{
    parse_refs_z, parse_stash_z, parse_unified_diff, parse_worktree_list_z, ParsedDiff, RefItem,
    StashItem,
};
use crate::git::runner::{GitRunner, RunOptions};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    pub name: String,
    pub fetch_url: String,
    pub push_url: String,
}

pub async fn list_refs(runner: &GitRunner, repo_path: &Path) -> AppResult<Vec<RefItem>> {
    let wt_out = runner
        .run_args(
            repo_path,
            vec!["worktree".into(), "list".into(), "--porcelain".into(), "-z".into()],
        )
        .await
        .ok();

    let mut branch_to_wt: HashMap<String, String> = HashMap::new();
    if let Some(out) = wt_out {
        for wt in parse_worktree_list_z(&out.stdout) {
            if let Some(b) = wt.branch {
                branch_to_wt.insert(b, wt.path);
            }
        }
    }

    let out = runner
        .run_args(
            repo_path,
            vec![
                "for-each-ref".into(),
                "--sort=-committerdate".into(),
                "--format=%(refname)%1f%(objectname)%1f%(upstream:short)%1f%(upstream:track)%1f%(HEAD)%1f%(committerdate:unix)%1f%(contents:subject)%00".into(),
                "refs/heads".into(),
                "refs/remotes".into(),
                "refs/tags".into(),
            ],
        )
        .await?;

    let mut items = parse_refs_z(&out.stdout);
    for item in &mut items {
        if item.kind == "local" {
            item.checked_out_in = branch_to_wt.get(&item.name).cloned();
        }
    }
    Ok(items)
}

fn validate_remote_name(name: &str) -> AppResult<&str> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Remote name cannot be empty".into()));
    }
    if trimmed.starts_with('-') {
        return Err(AppError::InvalidInput(
            "Remote name cannot start with '-'".into(),
        ));
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(AppError::InvalidInput(
            "Remote name cannot contain whitespace".into(),
        ));
    }
    Ok(trimmed)
}

fn validate_remote_url(url: &str) -> AppResult<&str> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Remote URL cannot be empty".into()));
    }
    Ok(trimmed)
}

pub async fn list_remotes(runner: &GitRunner, repo_path: &Path) -> AppResult<Vec<RemoteInfo>> {
    let out = runner
        .run_args(repo_path, vec!["remote".into(), "-v".into()])
        .await?;
    let mut map: HashMap<String, RemoteInfo> = HashMap::new();
    for line in out.stdout_str().lines() {
        let Some((name, rest)) = line.split_once('\t') else {
            continue;
        };
        let Some((url, kind)) = rest.rsplit_once(' ') else {
            continue;
        };
        let name = name.trim();
        let url = url.trim();
        let entry = map.entry(name.to_string()).or_insert_with(|| RemoteInfo {
            name: name.to_string(),
            fetch_url: String::new(),
            push_url: String::new(),
        });
        if kind.contains("fetch") {
            entry.fetch_url = url.to_string();
        } else if kind.contains("push") {
            entry.push_url = url.to_string();
        }
    }
    let mut list: Vec<RemoteInfo> = map.into_values().collect();
    list.sort_by(|a, b| match (a.name == "origin", b.name == "origin") {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.cmp(&b.name),
    });
    Ok(list)
}

pub async fn add_remote(
    runner: &GitRunner,
    repo_path: &Path,
    name: &str,
    url: &str,
    push_url: Option<&str>,
) -> AppResult<()> {
    let name = validate_remote_name(name)?;
    let url = validate_remote_url(url)?;
    runner
        .run_args(
            repo_path,
            vec!["remote".into(), "add".into(), "--".into(), name.into(), url.into()],
        )
        .await?;
    if let Some(p) = push_url.map(str::trim).filter(|s| !s.is_empty() && *s != url) {
        runner
            .run_args(
                repo_path,
                vec![
                    "remote".into(),
                    "set-url".into(),
                    "--push".into(),
                    name.into(),
                    p.into(),
                ],
            )
            .await?;
    }
    Ok(())
}

pub async fn set_remote_url(
    runner: &GitRunner,
    repo_path: &Path,
    name: &str,
    url: &str,
    push_url: Option<&str>,
) -> AppResult<()> {
    let name = validate_remote_name(name)?;
    let url = validate_remote_url(url)?;
    runner
        .run_args(
            repo_path,
            vec!["remote".into(), "set-url".into(), name.into(), url.into()],
        )
        .await?;
    if let Some(p) = push_url.map(str::trim).filter(|s| !s.is_empty() && *s != url) {
        runner
            .run_args(
                repo_path,
                vec![
                    "remote".into(),
                    "set-url".into(),
                    "--push".into(),
                    name.into(),
                    p.into(),
                ],
            )
            .await?;
    } else {
        let _ = runner
            .run(RunOptions {
                cwd: Some(repo_path),
                args: vec![
                    "config".into(),
                    "--unset-all".into(),
                    format!("remote.{name}.pushurl"),
                ],
                non_interactive: true,
                allow_nonzero: true,
                ..Default::default()
            })
            .await?;
    }
    Ok(())
}

pub async fn rename_remote(
    runner: &GitRunner,
    repo_path: &Path,
    old_name: &str,
    new_name: &str,
) -> AppResult<()> {
    let old_name = validate_remote_name(old_name)?;
    let new_name = validate_remote_name(new_name)?;
    if old_name == new_name {
        return Ok(());
    }
    runner
        .run_args(
            repo_path,
            vec!["remote".into(), "rename".into(), old_name.into(), new_name.into()],
        )
        .await?;
    Ok(())
}

pub async fn remove_remote(runner: &GitRunner, repo_path: &Path, name: &str) -> AppResult<()> {
    let name = validate_remote_name(name)?;
    runner
        .run_args(repo_path, vec!["remote".into(), "remove".into(), name.into()])
        .await?;
    Ok(())
}

pub async fn create_branch(
    runner: &GitRunner,
    repo_path: &Path,
    name: &str,
    start_point: Option<&str>,
    checkout: bool,
) -> AppResult<()> {
    let mut args = if checkout {
        vec!["checkout".into(), "-b".into(), name.into()]
    } else {
        vec!["branch".into(), name.into()]
    };
    if let Some(sp) = start_point.filter(|s| !s.trim().is_empty()) {
        args.push(sp.into());
    }
    runner.run_args(repo_path, args).await?;
    Ok(())
}

pub async fn checkout_branch(
    runner: &GitRunner,
    repo_path: &Path,
    target: &str,
    is_remote: bool,
) -> AppResult<()> {
    // Pre-check worktree conflict for local branch checkout for friendly jump UX
    if !is_remote {
        if let Ok(wt_out) = runner
            .run_args(
                repo_path,
                vec!["worktree".into(), "list".into(), "--porcelain".into(), "-z".into()],
            )
            .await
        {
            let cur_canon = std::fs::canonicalize(repo_path).unwrap_or_else(|_| repo_path.to_path_buf());
            for wt in parse_worktree_list_z(&wt_out.stdout) {
                if wt.branch.as_deref() == Some(target) {
                    let wt_canon =
                        std::fs::canonicalize(&wt.path).unwrap_or_else(|_| wt.path.clone().into());
                    if wt_canon != cur_canon {
                        return Err(AppError::BranchInUse {
                            branch: target.to_string(),
                            worktree_path: wt.path,
                        });
                    }
                }
            }
        }
    }

    let args = if is_remote {
        vec!["checkout".into(), "--track".into(), target.into()]
    } else {
        vec!["checkout".into(), target.into()]
    };
    runner.run_args(repo_path, args).await?;
    Ok(())
}

pub async fn rename_branch(
    runner: &GitRunner,
    repo_path: &Path,
    old_name: &str,
    new_name: &str,
) -> AppResult<()> {
    runner
        .run_args(repo_path, vec!["branch".into(), "-m".into(), old_name.into(), new_name.into()])
        .await?;
    Ok(())
}

pub async fn delete_branch(
    runner: &GitRunner,
    repo_path: &Path,
    name: &str,
    force: bool,
    is_remote: bool,
) -> AppResult<()> {
    if is_remote {
        let (remote, branch) = name
            .split_once('/')
            .ok_or_else(|| AppError::InvalidInput(format!("Invalid remote branch: {name}")))?;
        runner
            .run_args(
                repo_path,
                vec!["push".into(), remote.into(), "--delete".into(), branch.into()],
            )
            .await?;
    } else {
        runner
            .run_args(
                repo_path,
                vec!["branch".into(), if force { "-D" } else { "-d" }.into(), name.into()],
            )
            .await?;
    }
    Ok(())
}

pub async fn merge_branch(
    runner: &GitRunner,
    repo_path: &Path,
    source: &str,
    no_ff: bool,
    ff_only: bool,
) -> AppResult<String> {
    let mut args = vec!["merge".into()];
    if no_ff {
        args.push("--no-ff".into());
    } else if ff_only {
        args.push("--ff-only".into());
    }
    args.push(source.into());
    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args,
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await?;
    if out.code != 0 && !out.stdout_str().contains("CONFLICT") && !out.stderr.contains("CONFLICT") {
        return Err(AppError::GitCommand {
            code: out.code,
            stderr: if out.stderr.is_empty() {
                out.stdout_str()
            } else {
                out.stderr
            },
        });
    }
    Ok(format!("{}\n{}", out.stdout_str(), out.stderr).trim().to_string())
}

pub async fn create_tag(
    runner: &GitRunner,
    repo_path: &Path,
    name: &str,
    target: Option<&str>,
    message: Option<&str>,
) -> AppResult<()> {
    let mut args = vec!["tag".into()];
    if let Some(msg) = message.filter(|m| !m.trim().is_empty()) {
        args.push("-a".into());
        args.push(name.into());
        args.push("-m".into());
        args.push(msg.into());
    } else {
        args.push(name.into());
    }
    if let Some(t) = target.filter(|s| !s.trim().is_empty()) {
        args.push(t.into());
    }
    runner.run_args(repo_path, args).await?;
    Ok(())
}

pub async fn delete_tag(runner: &GitRunner, repo_path: &Path, name: &str) -> AppResult<()> {
    runner
        .run_args(repo_path, vec!["tag".into(), "-d".into(), name.into()])
        .await?;
    Ok(())
}

pub async fn push_tag(
    runner: &GitRunner,
    repo_path: &Path,
    remote: &str,
    name: &str,
) -> AppResult<()> {
    runner
        .run_args(repo_path, vec!["push".into(), remote.into(), name.into()])
        .await?;
    Ok(())
}

pub async fn fetch_stream<F>(
    runner: &GitRunner,
    repo_path: &Path,
    remote: Option<&str>,
    prune: bool,
    auth: Option<&GitAuthInput>,
    cancel: Option<CancellationToken>,
    on_line: F,
) -> AppResult<()>
where
    F: FnMut(String) + Send,
{
    let mut args = vec!["fetch".into(), "--progress".into()];
    if prune {
        args.push("--prune".into());
    }
    match remote.filter(|s| !s.is_empty()) {
        Some(r) => args.push(r.into()),
        None => args.push("--all".into()),
    }
    let auth_guard = AuthEnvGuard::prepare(auth)?;
    runner
        .run_streaming(
            RunOptions {
                cwd: Some(repo_path),
                args,
                env: auth_guard.env.clone(),
                non_interactive: true,
                cancel,
                ..Default::default()
            },
            on_line,
        )
        .await?;
    if let Some(auth_in) = auth {
        if let Some(url) = resolve_remote_url(runner, repo_path, remote).await {
            approve_https_credentials(runner, &url, auth_in).await;
        }
        if auth_in.save_credentials.unwrap_or(false) {
            if let Some(ssh_cmd) = auth_guard.ssh_command_for_config() {
                let _ = persist_repo_ssh_command(runner, repo_path, ssh_cmd).await;
            }
        }
    }
    Ok(())
}

pub async fn pull_stream<F>(
    runner: &GitRunner,
    repo_path: &Path,
    strategy: &str, // "ff-only" | "merge" | "rebase"
    auth: Option<&GitAuthInput>,
    cancel: Option<CancellationToken>,
    on_line: F,
) -> AppResult<()>
where
    F: FnMut(String) + Send,
{
    let mut args = vec!["pull".into(), "--progress".into()];
    match strategy {
        "ff-only" => args.push("--ff-only".into()),
        "rebase" => args.push("--rebase".into()),
        _ => args.push("--no-rebase".into()),
    }
    let auth_guard = AuthEnvGuard::prepare(auth)?;
    runner
        .run_streaming(
            RunOptions {
                cwd: Some(repo_path),
                args,
                env: auth_guard.env.clone(),
                non_interactive: true,
                cancel,
                ..Default::default()
            },
            on_line,
        )
        .await?;
    if let Some(auth_in) = auth {
        if let Some(url) = resolve_remote_url(runner, repo_path, None).await {
            approve_https_credentials(runner, &url, auth_in).await;
        }
        if auth_in.save_credentials.unwrap_or(false) {
            if let Some(ssh_cmd) = auth_guard.ssh_command_for_config() {
                let _ = persist_repo_ssh_command(runner, repo_path, ssh_cmd).await;
            }
        }
    }
    Ok(())
}

pub async fn push_stream<F>(
    runner: &GitRunner,
    repo_path: &Path,
    remote: Option<&str>,
    branch: Option<&str>,
    force_with_lease: bool,
    set_upstream: bool,
    tags: bool,
    auth: Option<&GitAuthInput>,
    cancel: Option<CancellationToken>,
    on_line: F,
) -> AppResult<()>
where
    F: FnMut(String) + Send,
{
    let mut args = vec!["push".into(), "--progress".into()];
    if force_with_lease {
        args.push("--force-with-lease".into());
    }
    if set_upstream {
        args.push("-u".into());
    }
    if tags {
        args.push("--tags".into());
    }
    if let Some(r) = remote.filter(|s| !s.is_empty()) {
        args.push(r.into());
        if let Some(b) = branch.filter(|s| !s.is_empty()) {
            args.push(b.into());
        }
    }
    let auth_guard = AuthEnvGuard::prepare(auth)?;
    runner
        .run_streaming(
            RunOptions {
                cwd: Some(repo_path),
                args,
                env: auth_guard.env.clone(),
                non_interactive: true,
                cancel,
                ..Default::default()
            },
            on_line,
        )
        .await?;
    if let Some(auth_in) = auth {
        if let Some(url) = resolve_remote_url(runner, repo_path, remote).await {
            approve_https_credentials(runner, &url, auth_in).await;
        }
        if auth_in.save_credentials.unwrap_or(false) {
            if let Some(ssh_cmd) = auth_guard.ssh_command_for_config() {
                let _ = persist_repo_ssh_command(runner, repo_path, ssh_cmd).await;
            }
        }
    }
    Ok(())
}

pub async fn list_stashes(runner: &GitRunner, repo_path: &Path) -> AppResult<Vec<StashItem>> {
    let out = runner
        .run_args(
            repo_path,
            vec![
                "stash".into(),
                "list".into(),
                "-z".into(),
                "--format=%gd%x1f%H%x1f%at%x1f%gs".into(),
            ],
        )
        .await?;
    Ok(parse_stash_z(&out.stdout))
}

pub async fn save_stash(
    runner: &GitRunner,
    repo_path: &Path,
    message: Option<&str>,
    include_untracked: bool,
    keep_index: bool,
    paths: Option<&[String]>,
) -> AppResult<()> {
    let mut args = vec!["stash".into(), "push".into()];
    if include_untracked {
        args.push("-u".into());
    }
    if keep_index {
        args.push("-k".into());
    }
    if let Some(msg) = message.filter(|m| !m.trim().is_empty()) {
        args.push("-m".into());
        args.push(msg.into());
    }
    if let Some(p_list) = paths {
        let filtered: Vec<String> = p_list
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if !filtered.is_empty() {
            args.push("--".into());
            args.extend(filtered);
        }
    }
    runner.run_args(repo_path, args).await?;
    Ok(())
}

pub async fn apply_stash(
    runner: &GitRunner,
    repo_path: &Path,
    ref_name: &str,
    pop: bool,
) -> AppResult<()> {
    let cmd = if pop { "pop" } else { "apply" };
    runner
        .run_args(repo_path, vec!["stash".into(), cmd.into(), ref_name.into()])
        .await?;
    Ok(())
}

pub async fn drop_stash(runner: &GitRunner, repo_path: &Path, ref_name: &str) -> AppResult<()> {
    runner
        .run_args(repo_path, vec!["stash".into(), "drop".into(), ref_name.into()])
        .await?;
    Ok(())
}

pub async fn stash_to_branch(
    runner: &GitRunner,
    repo_path: &Path,
    branch_name: &str,
    ref_name: &str,
) -> AppResult<()> {
    runner
        .run_args(
            repo_path,
            vec!["stash".into(), "branch".into(), branch_name.into(), ref_name.into()],
        )
        .await?;
    Ok(())
}

pub async fn show_stash_diff(
    runner: &GitRunner,
    repo_path: &Path,
    ref_name: &str,
) -> AppResult<ParsedDiff> {
    let out = runner
        .run_args(
            repo_path,
            vec!["stash".into(), "show".into(), "-p".into(), "--include-untracked".into(), ref_name.into()],
        )
        .await?;
    Ok(parse_unified_diff(ref_name, &out.stdout_str()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StashFileChange {
    pub status: String,
    pub path: String,
    pub orig_path: Option<String>,
    pub is_untracked: bool,
}

pub async fn get_stash_files(
    runner: &GitRunner,
    repo_path: &Path,
    ref_name: &str,
) -> AppResult<Vec<StashFileChange>> {
    let out = runner
        .run_args(
            repo_path,
            vec![
                "stash".into(),
                "show".into(),
                "--name-status".into(),
                "--include-untracked".into(),
                "-z".into(),
                ref_name.into(),
            ],
        )
        .await?;

    let mut untracked_set: HashSet<String> = HashSet::new();
    if let Ok(u_out) = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec![
                "ls-tree".into(),
                "-r".into(),
                "--name-only".into(),
                "-z".into(),
                format!("{ref_name}^3"),
            ],
            non_interactive: true,
            allow_nonzero: true,
            ..Default::default()
        })
        .await
    {
        if u_out.code == 0 {
            for item in u_out.stdout.split(|b| *b == 0).filter(|s| !s.is_empty()) {
                untracked_set.insert(String::from_utf8_lossy(item).to_string());
            }
        }
    }

    let tokens: Vec<&[u8]> = out
        .stdout
        .split(|b| *b == 0)
        .filter(|s| !s.is_empty())
        .collect();

    let mut files = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let code = String::from_utf8_lossy(tokens[i]).trim().to_string();
        i += 1;
        if code.starts_with('R') || code.starts_with('C') {
            let orig = tokens.get(i).map(|b| String::from_utf8_lossy(b).to_string());
            let path = tokens
                .get(i + 1)
                .map(|b| String::from_utf8_lossy(b).to_string())
                .unwrap_or_default();
            i += 2;
            let is_untracked = untracked_set.contains(&path);
            files.push(StashFileChange {
                status: code.chars().next().unwrap_or('R').to_string(),
                path,
                orig_path: orig,
                is_untracked,
            });
        } else if let Some(p) = tokens.get(i) {
            i += 1;
            let path = String::from_utf8_lossy(p).to_string();
            let is_untracked = untracked_set.contains(&path);
            files.push(StashFileChange {
                status: code.chars().next().unwrap_or('M').to_string(),
                path,
                orig_path: None,
                is_untracked,
            });
        }
    }

    Ok(files)
}

pub async fn get_stash_file_diff(
    runner: &GitRunner,
    repo_path: &Path,
    ref_name: &str,
    file_path: &str,
    is_untracked: bool,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<ParsedDiff> {
    let mut args = if is_untracked {
        vec![
            "show".into(),
            "--format=".into(),
            format!("-U{context_lines}"),
        ]
    } else {
        vec!["diff".into(), format!("-U{context_lines}")]
    };

    if ignore_whitespace {
        args.push("-w".into());
    }

    if is_untracked {
        args.push(format!("{ref_name}^3"));
    } else {
        args.push(format!("{ref_name}^1"));
        args.push(ref_name.to_string());
    }

    args.push("--".into());
    args.push(file_path.to_string());

    let out = runner.run_args(repo_path, args).await?;
    Ok(parse_unified_diff(file_path, &out.stdout_str()))
}

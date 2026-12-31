use crate::error::{AppError, AppResult};
use crate::git::graph::{GraphLayout, GraphRow, RawCommit, RefBadge};
use crate::git::parse::{merge_compare_files, parse_unified_diff, CompareFileChange, ParsedDiff};
use crate::git::runner::{GitRunner, RunOptions};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoDirs {
    pub worktree_root: PathBuf,
    pub git_dir: PathBuf,
    pub common_dir: PathBuf,
    pub is_worktree: bool,
}

/// Fast repo inspection using pure-Rust `gix` (zero subprocess spawn).
pub fn inspect_repo_dirs(path: &Path) -> AppResult<RepoDirs> {
    let repo = gix::open(path).map_err(|e| AppError::Repo(format!("Not a valid git repo: {e}")))?;
    let worktree_root = repo
        .work_dir()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| path.to_path_buf());
    let git_dir = repo.git_dir().to_path_buf();
    let common_dir = repo.common_dir().to_path_buf();
    let is_worktree = std::fs::canonicalize(&git_dir).unwrap_or_else(|_| git_dir.clone())
        != std::fs::canonicalize(&common_dir).unwrap_or_else(|_| common_dir.clone());

    Ok(RepoDirs {
        worktree_root,
        git_dir,
        common_dir,
        is_worktree,
    })
}

/// Collect commit metadata & refs rapidly using `gix` when doing default full graph walk,
/// falling back gracefully to `git log` for complex filters (search/author/path/date).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryQuery {
    pub limit: usize,
    pub skip: usize,
    /// "all" | "head" | specific branch/ref name
    pub scope: Option<String>,
    pub search: Option<String>,
    /// "message" (default, --grep) | "pickaxe" (-S) | "diff" (-G)
    pub search_mode: Option<String>,
    pub author: Option<String>,
    pub file_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub rows: Vec<GraphRow>,
    pub has_more: bool,
}

pub async fn load_history_page(
    runner: &GitRunner,
    repo_path: &Path,
    query: &HistoryQuery,
    worktree_heads: &HashMap<String, String>,
) -> AppResult<HistoryPage> {
    let limit = query.limit.clamp(1, 2000);
    let skip = query.skip;

    let refs_by_oid = collect_ref_badges(repo_path, worktree_heads).unwrap_or_default();

    // Fast path: unfiltered walk via pure-Rust `gix` (memory-mapped packfiles, blazing fast)
    let has_filter = query.search.as_deref().is_some_and(|s| !s.trim().is_empty())
        || query.author.as_deref().is_some_and(|s| !s.trim().is_empty())
        || query.file_path.as_deref().is_some_and(|s| !s.trim().is_empty());

    let scope_is_all = query.scope.as_deref().unwrap_or("all") == "all";

    let raw_commits = if !has_filter && scope_is_all {
        let p = repo_path.to_path_buf();
        let wanted = limit + 1;
        tokio::task::spawn_blocking(move || read_commits_gix(&p, skip, wanted))
            .await
            .map_err(|e| AppError::Repo(format!("History worker failed: {e}")))??
    } else {
        read_commits_cli(runner, repo_path, query, skip, limit + 1).await?
    };

    let has_more = raw_commits.len() > limit;
    let slice: Vec<RawCommit> = raw_commits.into_iter().take(limit).collect();

    // Note: For accurate multi-page continuation we layout the batch; UI loads from top or appends
    let rows = GraphLayout::layout_batch(slice, &refs_by_oid);

    Ok(HistoryPage { rows, has_more })
}

fn collect_ref_badges(
    repo_path: &Path,
    worktree_heads: &HashMap<String, String>,
) -> AppResult<HashMap<String, Vec<RefBadge>>> {
    let repo = gix::open(repo_path).map_err(|e| AppError::Repo(e.to_string()))?;
    let mut map: HashMap<String, Vec<RefBadge>> = HashMap::new();

    if let Ok(head_id) = repo.head_id() {
        let oid = head_id.to_string();
        map.entry(oid).or_default().push(RefBadge {
            name: "HEAD".into(),
            kind: "head".into(),
        });
    }

    if let Ok(platform) = repo.references() {
        if let Ok(iter) = platform.all() {
            for r in iter.flatten() {
                let full = r.name().as_bstr().to_string();
                let target_oid = match r.into_fully_peeled_id() {
                    Ok(id) => id.to_string(),
                    Err(_) => continue,
                };
                if let Some(name) = full.strip_prefix("refs/heads/") {
                    map.entry(target_oid.clone()).or_default().push(RefBadge {
                        name: name.to_string(),
                        kind: "local".into(),
                    });
                } else if let Some(name) = full.strip_prefix("refs/remotes/") {
                    if !name.ends_with("/HEAD") {
                        map.entry(target_oid).or_default().push(RefBadge {
                            name: name.to_string(),
                            kind: "remote".into(),
                        });
                    }
                } else if let Some(name) = full.strip_prefix("refs/tags/") {
                    map.entry(target_oid).or_default().push(RefBadge {
                        name: name.to_string(),
                        kind: "tag".into(),
                    });
                } else if full == "refs/stash" {
                    map.entry(target_oid).or_default().push(RefBadge {
                        name: "stash".into(),
                        kind: "stash".into(),
                    });
                }
            }
        }
    }

    for (oid, wt_name) in worktree_heads {
        map.entry(oid.clone()).or_default().push(RefBadge {
            name: wt_name.clone(),
            kind: "worktree".into(),
        });
    }

    Ok(map)
}

fn read_commits_gix(repo_path: &Path, skip: usize, take: usize) -> AppResult<Vec<RawCommit>> {
    let repo = gix::open(repo_path).map_err(|e| AppError::Repo(e.to_string()))?;

    let mut tips = Vec::new();
    if let Ok(head_id) = repo.head_id() {
        tips.push(head_id.detach());
    }
    if let Ok(platform) = repo.references() {
        if let Ok(iter) = platform.all() {
            for r in iter.flatten() {
                let full = r.name().as_bstr().to_string();
                if full.starts_with("refs/heads/")
                    || (full.starts_with("refs/remotes/") && !full.ends_with("/HEAD"))
                    || full.starts_with("refs/tags/")
                {
                    if let Ok(peeled) = r.into_fully_peeled_id() {
                        tips.push(peeled.detach());
                    }
                }
            }
        }
    }

    if tips.is_empty() {
        return Ok(Vec::new());
    }

    let walk = repo
        .rev_walk(tips)
        .sorting(gix::revision::walk::Sorting::ByCommitTime(Default::default()))
        .all()
        .map_err(|e| AppError::Repo(format!("RevWalk failed: {e}")))?;

    let mut commits = Vec::with_capacity(take.min(1024));
    for item in walk.skip(skip).take(take) {
        let Ok(info) = item else { continue };
        let Ok(commit) = repo.find_commit(info.id) else { continue };
        let oid = info.id.to_string();
        let short_oid = oid.chars().take(7).collect();
        let parents: Vec<String> = commit.parent_ids().map(|p| p.to_string()).collect();
        let author = commit.author().ok();
        let author_name = author
            .as_ref()
            .map(|a| a.name.to_string())
            .unwrap_or_default();
        let author_email = author
            .as_ref()
            .map(|a| a.email.to_string())
            .unwrap_or_default();
        let author_time = author.as_ref().map(|a| a.time.seconds).unwrap_or(0);
        let msg = commit.message_raw_sloppy().to_string();
        let mut lines = msg.lines();
        let summary = lines.next().unwrap_or("").to_string();
        let body = lines.collect::<Vec<_>>().join("\n").trim().to_string();

        commits.push(RawCommit {
            oid,
            short_oid,
            parents,
            author_name,
            author_email,
            author_time,
            summary,
            body,
        });
    }

    Ok(commits)
}

async fn read_commits_cli(
    runner: &GitRunner,
    repo_path: &Path,
    query: &HistoryQuery,
    skip: usize,
    take: usize,
) -> AppResult<Vec<RawCommit>> {
    let mut args = vec![
        "log".to_string(),
        "-z".to_string(),
        "--topo-order".to_string(),
        format!("--skip={skip}"),
        format!("-n{take}"),
        "--format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%b".to_string(),
    ];

    match query.scope.as_deref().unwrap_or("all") {
        "all" => {
            args.push("--all".into());
        }
        "head" => {
            args.push("HEAD".into());
        }
        other => {
            args.push(other.to_string());
        }
    }

    if let Some(ref s) = query.search {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            args.push("-i".into());
            match query.search_mode.as_deref().unwrap_or("message") {
                "pickaxe" => {
                    args.push(format!("-S{trimmed}"));
                }
                "diff" => {
                    args.push(format!("-G{trimmed}"));
                }
                "message" => {
                    args.push(format!("--grep={trimmed}"));
                }
                other => {
                    return Err(AppError::InvalidInput(format!(
                        "Unsupported history search mode: '{other}'"
                    )));
                }
            }
        }
    }
    if let Some(ref a) = query.author {
        let trimmed = a.trim();
        if !trimmed.is_empty() {
            args.push("-i".into());
            args.push(format!("--author={trimmed}"));
        }
    }
    if let Some(ref fp) = query.file_path {
        let trimmed = fp.trim();
        if !trimmed.is_empty() {
            args.push("--follow".into());
            args.push("--".into());
            args.push(trimmed.to_string());
        }
    }

    let out = runner.run_args(repo_path, args).await?;
    let mut commits = Vec::new();
    for rec in out.stdout.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let s = String::from_utf8_lossy(rec);
        let fields: Vec<&str> = s.trim_start_matches('\n').split('\x1f').collect();
        if fields.len() < 7 {
            continue;
        }
        let parents = if fields[2].trim().is_empty() {
            Vec::new()
        } else {
            fields[2]
                .split_whitespace()
                .map(|p| p.to_string())
                .collect()
        };
        commits.push(RawCommit {
            oid: fields[0].to_string(),
            short_oid: fields[1].to_string(),
            parents,
            author_name: fields[3].to_string(),
            author_email: fields[4].to_string(),
            author_time: fields[5].parse().unwrap_or(0),
            summary: fields[6].to_string(),
            body: fields.get(7).copied().unwrap_or("").trim().to_string(),
        });
    }
    Ok(commits)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileChange {
    pub status: String,
    pub path: String,
    pub orig_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    pub oid: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub author_time: i64,
    pub committer_name: String,
    pub committer_time: i64,
    pub summary: String,
    pub body: String,
    pub files: Vec<CommitFileChange>,
}

pub async fn get_commit_detail(
    runner: &GitRunner,
    repo_path: &Path,
    oid: &str,
) -> AppResult<CommitDetail> {
    let meta_out = runner
        .run_args(
            repo_path,
            vec![
                "show".into(),
                "--no-patch".into(),
                "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%s%x1f%b".into(),
                oid.into(),
            ],
        )
        .await?;
    let meta_s = meta_out.stdout_str();
    let f: Vec<&str> = meta_s.trim_end_matches('\n').split('\x1f').collect();
    if f.len() < 8 {
        return Err(AppError::Repo(format!("Cannot inspect commit {oid}")));
    }

    let files_out = runner
        .run_args(
            repo_path,
            vec![
                "diff-tree".into(),
                "--no-commit-id".into(),
                "--name-status".into(),
                "-r".into(),
                "-M".into(),
                "-z".into(),
                oid.into(),
            ],
        )
        .await?;

    let tokens: Vec<&[u8]> = files_out
        .stdout
        .split(|b| *b == 0)
        .filter(|s| !s.is_empty())
        .collect();
    let mut files = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let code = String::from_utf8_lossy(tokens[i]).to_string();
        i += 1;
        if code.starts_with('R') || code.starts_with('C') {
            let orig = tokens.get(i).map(|b| String::from_utf8_lossy(b).to_string());
            let path = tokens
                .get(i + 1)
                .map(|b| String::from_utf8_lossy(b).to_string())
                .unwrap_or_default();
            i += 2;
            files.push(CommitFileChange {
                status: code.chars().next().unwrap_or('R').to_string(),
                path,
                orig_path: orig,
            });
        } else if let Some(p) = tokens.get(i) {
            i += 1;
            files.push(CommitFileChange {
                status: code,
                path: String::from_utf8_lossy(p).to_string(),
                orig_path: None,
            });
        }
    }

    let parents = if f[1].trim().is_empty() {
        Vec::new()
    } else {
        f[1].split_whitespace().map(|s| s.to_string()).collect()
    };

    Ok(CommitDetail {
        oid: f[0].to_string(),
        parents,
        author_name: f[2].to_string(),
        author_email: f[3].to_string(),
        author_time: f[4].parse().unwrap_or(0),
        committer_name: f[5].to_string(),
        committer_time: f[6].parse().unwrap_or(0),
        summary: f[7].to_string(),
        body: f.get(8).copied().unwrap_or("").trim().to_string(),
        files,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitSummary {
    pub oid: String,
    pub short_oid: String,
    pub author_name: String,
    pub author_time: i64,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitComparison {
    pub base: CommitSummary,
    pub target: CommitSummary,
    pub mode: String, // "two-dot" | "three-dot"
    pub behind_count: usize,
    pub ahead_count: usize,
    pub behind_commits: Vec<CommitSummary>,
    pub ahead_commits: Vec<CommitSummary>,
    pub total_additions: usize,
    pub total_deletions: usize,
    pub files: Vec<CompareFileChange>,
}

fn parse_commit_summaries_z(raw: &[u8]) -> Vec<CommitSummary> {
    let mut out = Vec::new();
    for rec in raw.split(|b| *b == 0) {
        if rec.is_empty() {
            continue;
        }
        let s = String::from_utf8_lossy(rec);
        let f: Vec<&str> = s.trim_start_matches('\n').split('\x1f').collect();
        if f.len() < 5 {
            continue;
        }
        out.push(CommitSummary {
            oid: f[0].to_string(),
            short_oid: f[1].to_string(),
            author_name: f[2].to_string(),
            author_time: f[3].parse().unwrap_or(0),
            summary: f[4].to_string(),
        });
    }
    out
}

fn validate_rev_input(rev: &str) -> AppResult<&str> {
    let trimmed = rev.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Revision cannot be empty".into()));
    }
    if trimmed.starts_with('-')
        || trimmed.contains("..")
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(AppError::InvalidInput(format!(
            "Invalid revision expression: '{trimmed}'"
        )));
    }
    Ok(trimmed)
}

fn normalize_compare_mode(mode: Option<&str>) -> AppResult<&'static str> {
    match mode.unwrap_or("two-dot") {
        "two-dot" => Ok("two-dot"),
        "three-dot" => Ok("three-dot"),
        other => Err(AppError::InvalidInput(format!(
            "Unsupported compare mode: '{other}'"
        ))),
    }
}

async fn resolve_commit_summary(
    runner: &GitRunner,
    repo_path: &Path,
    rev: &str,
) -> AppResult<CommitSummary> {
    let valid = validate_rev_input(rev)?;
    let target_spec = format!("{valid}^{{commit}}");
    let out = runner
        .run_args(
            repo_path,
            vec![
                "show".into(),
                "--no-patch".into(),
                "--format=%H%x1f%h%x1f%an%x1f%at%x1f%s".into(),
                target_spec,
            ],
        )
        .await?;
    let s = out.stdout_str();
    let f: Vec<&str> = s.trim_end_matches('\n').split('\x1f').collect();
    if f.len() < 5 {
        return Err(AppError::Repo(format!("Cannot resolve commit '{valid}'")));
    }
    Ok(CommitSummary {
        oid: f[0].to_string(),
        short_oid: f[1].to_string(),
        author_name: f[2].to_string(),
        author_time: f[3].parse().unwrap_or(0),
        summary: f[4].to_string(),
    })
}

pub async fn compare_commits(
    runner: &GitRunner,
    repo_path: &Path,
    base_rev: &str,
    target_rev: &str,
    mode: Option<&str>,
) -> AppResult<CommitComparison> {
    let mode_str = normalize_compare_mode(mode)?;
    let (base, target) = tokio::try_join!(
        resolve_commit_summary(runner, repo_path, base_rev),
        resolve_commit_summary(runner, repo_path, target_rev)
    )?;

    if base.oid == target.oid {
        return Ok(CommitComparison {
            base,
            target,
            mode: mode_str.to_string(),
            behind_count: 0,
            ahead_count: 0,
            behind_commits: Vec::new(),
            ahead_commits: Vec::new(),
            total_additions: 0,
            total_deletions: 0,
            files: Vec::new(),
        });
    }

    let range_args: Vec<String> = if mode_str == "three-dot" {
        vec![format!("{}...{}", base.oid, target.oid)]
    } else {
        vec![base.oid.clone(), target.oid.clone()]
    };

    let mut ns_args = vec![
        "diff".into(),
        "--name-status".into(),
        "-M".into(),
        "-z".into(),
    ];
    ns_args.extend(range_args.iter().cloned());

    let mut num_args = vec![
        "diff".into(),
        "--numstat".into(),
        "-M".into(),
        "-z".into(),
    ];
    num_args.extend(range_args.iter().cloned());

    let count_args = vec![
        "rev-list".into(),
        "--left-right".into(),
        "--count".into(),
        format!("{}...{}", base.oid, target.oid),
    ];

    let ahead_log_args = vec![
        "log".into(),
        "-n150".into(),
        "-z".into(),
        "--format=%H%x1f%h%x1f%an%x1f%at%x1f%s".into(),
        format!("{}..{}", base.oid, target.oid),
    ];

    let behind_log_args = vec![
        "log".into(),
        "-n150".into(),
        "-z".into(),
        "--format=%H%x1f%h%x1f%an%x1f%at%x1f%s".into(),
        format!("{}..{}", target.oid, base.oid),
    ];

    let (ns_res, num_res, count_res, ahead_log_res, behind_log_res) = tokio::join!(
        runner.run_args(repo_path, ns_args),
        runner.run_args(repo_path, num_args),
        runner.run_args(repo_path, count_args),
        runner.run_args(repo_path, ahead_log_args),
        runner.run_args(repo_path, behind_log_args)
    );

    let ns_out = ns_res?;
    let num_out = num_res?;

    let (behind_count, ahead_count) = match count_res {
        Ok(out) => {
            let text = out.stdout_str();
            let mut parts = text.split_whitespace();
            let left = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            let right = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            (left, right)
        }
        Err(_) => (0, 0),
    };

    let ahead_commits = ahead_log_res
        .map(|o| parse_commit_summaries_z(&o.stdout))
        .unwrap_or_default();
    let behind_commits = behind_log_res
        .map(|o| parse_commit_summaries_z(&o.stdout))
        .unwrap_or_default();

    let files = merge_compare_files(&ns_out.stdout, &num_out.stdout);
    let total_additions = files.iter().map(|f| f.additions).sum();
    let total_deletions = files.iter().map(|f| f.deletions).sum();

    Ok(CommitComparison {
        base,
        target,
        mode: mode_str.to_string(),
        behind_count,
        ahead_count,
        behind_commits,
        ahead_commits,
        total_additions,
        total_deletions,
        files,
    })
}

pub async fn get_compare_file_diff(
    runner: &GitRunner,
    repo_path: &Path,
    base_oid: &str,
    target_oid: &str,
    file_path: &str,
    orig_path: Option<&str>,
    mode: Option<&str>,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<ParsedDiff> {
    let base = validate_rev_input(base_oid)?;
    let target = validate_rev_input(target_oid)?;
    let mode_str = normalize_compare_mode(mode)?;

    let mut args = vec![
        "diff".into(),
        "-M".into(),
        format!("-U{context_lines}"),
    ];
    if ignore_whitespace {
        args.push("-w".into());
    }
    if mode_str == "three-dot" {
        args.push(format!("{base}...{target}"));
    } else {
        args.push(base.to_string());
        args.push(target.to_string());
    }
    args.push("--".into());
    if let Some(orig) = orig_path {
        if !orig.is_empty() && orig != file_path {
            args.push(orig.to_string());
        }
    }
    args.push(file_path.to_string());

    let out = runner.run_args(repo_path, args).await?;
    Ok(parse_unified_diff(file_path, &out.stdout_str()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileBranchDiffResult {
    pub file_path: String,
    pub branch_rev: String,
    pub branch_oid: String,
    pub branch_short_oid: String,
    pub source: String,
    pub reversed: bool,
    pub exists_in_branch: bool,
    pub exists_in_current: bool,
    pub status: String,
    pub diff: ParsedDiff,
}

async fn git_object_exists(runner: &GitRunner, repo_path: &Path, spec: String) -> AppResult<bool> {
    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["cat-file".into(), "-e".into(), spec],
            allow_nonzero: true,
            non_interactive: true,
            ..Default::default()
        })
        .await?;
    Ok(out.code == 0)
}

async fn resolve_optional_commit_oid(
    runner: &GitRunner,
    repo_path: &Path,
    rev: &str,
) -> AppResult<Option<String>> {
    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["rev-parse".into(), "--verify".into(), format!("{rev}^{{commit}}")],
            allow_nonzero: true,
            non_interactive: true,
            ..Default::default()
        })
        .await?;
    if out.code != 0 {
        return Ok(None);
    }
    let oid = out.stdout_str().trim().to_string();
    if oid.is_empty() {
        Ok(None)
    } else {
        Ok(Some(oid))
    }
}

async fn empty_tree_oid(runner: &GitRunner, repo_path: &Path) -> AppResult<String> {
    let out = runner
        .run(RunOptions {
            cwd: Some(repo_path),
            args: vec!["hash-object".into(), "-t".into(), "tree".into(), "--stdin".into()],
            stdin_bytes: Some(Vec::new()),
            non_interactive: true,
            ..Default::default()
        })
        .await?;
    Ok(out.stdout_str().trim().to_string())
}

pub async fn get_file_branch_diff(
    runner: &GitRunner,
    repo_path: &Path,
    file_path: &str,
    branch_rev: &str,
    source: &str,
    reversed: bool,
    ignore_whitespace: bool,
    context_lines: u32,
) -> AppResult<FileBranchDiffResult> {
    let valid_branch = validate_rev_input(branch_rev)?;
    let valid_path = validate_working_file_path(file_path, false)?;
    let rel_slash = valid_path.replace('\\', "/");

    let source_str = match source {
        "workingTree" => "workingTree",
        "head" => "head",
        other => {
            return Err(AppError::InvalidInput(format!(
                "Unsupported file compare source: '{other}'"
            )));
        }
    };

    let branch_oid = resolve_optional_commit_oid(runner, repo_path, valid_branch)
        .await?
        .ok_or_else(|| AppError::Repo(format!("Cannot resolve branch '{valid_branch}'")))?;
    let branch_short_oid: String = branch_oid.chars().take(7).collect();

    let exists_in_branch =
        git_object_exists(runner, repo_path, format!("{branch_oid}:{rel_slash}")).await?;

    let (exists_in_current, head_oid) = if source_str == "workingTree" {
        let full = repo_path.join(valid_path);
        let exists = std::fs::symlink_metadata(&full)
            .map(|m| !m.is_dir())
            .unwrap_or(false);
        (exists, None)
    } else {
        let h_oid = resolve_optional_commit_oid(runner, repo_path, "HEAD").await?;
        let exists = match &h_oid {
            Some(oid) => git_object_exists(runner, repo_path, format!("{oid}:{rel_slash}")).await?,
            None => false,
        };
        (exists, h_oid)
    };

    if !exists_in_branch && !exists_in_current {
        return Ok(FileBranchDiffResult {
            file_path: rel_slash.clone(),
            branch_rev: valid_branch.to_string(),
            branch_oid,
            branch_short_oid,
            source: source_str.to_string(),
            reversed,
            exists_in_branch,
            exists_in_current,
            status: "missing_both".into(),
            diff: parse_unified_diff(&rel_slash, ""),
        });
    }

    let raw_diff = if source_str == "workingTree" {
        if !exists_in_branch && exists_in_current {
            let null_path = if cfg!(target_os = "windows") {
                "NUL"
            } else {
                "/dev/null"
            };
            let mut args = vec![
                "diff".into(),
                "--no-index".into(),
                format!("-U{context_lines}"),
            ];
            if ignore_whitespace {
                args.push("-w".into());
            }
            args.push("--".into());
            if reversed {
                args.push(rel_slash.clone());
                args.push(null_path.into());
            } else {
                args.push(null_path.into());
                args.push(rel_slash.clone());
            }
            let out = runner
                .run(RunOptions {
                    cwd: Some(repo_path),
                    args,
                    allow_nonzero: true,
                    non_interactive: true,
                    ..Default::default()
                })
                .await?;
            if out.code > 1 {
                return Err(AppError::GitCommand {
                    code: out.code,
                    stderr: out.stderr,
                });
            }
            out.stdout_str()
        } else {
            let mut args = vec!["diff".into(), format!("-U{context_lines}")];
            if ignore_whitespace {
                args.push("-w".into());
            }
            if reversed {
                args.push("-R".into());
            }
            args.push(branch_oid.clone());
            args.push("--".into());
            args.push(rel_slash.clone());
            let out = runner.run_args(repo_path, args).await?;
            out.stdout_str()
        }
    } else {
        let right_oid = match head_oid {
            Some(oid) => oid,
            None => empty_tree_oid(runner, repo_path).await?,
        };
        let mut args = vec!["diff".into(), format!("-U{context_lines}")];
        if ignore_whitespace {
            args.push("-w".into());
        }
        if reversed {
            args.push(right_oid);
            args.push(branch_oid.clone());
        } else {
            args.push(branch_oid.clone());
            args.push(right_oid);
        }
        args.push("--".into());
        args.push(rel_slash.clone());
        let out = runner.run_args(repo_path, args).await?;
        out.stdout_str()
    };

    let diff = parse_unified_diff(&rel_slash, &raw_diff);
    let status = if !exists_in_branch && exists_in_current {
        "only_in_current"
    } else if exists_in_branch && !exists_in_current {
        "only_in_branch"
    } else if !diff.is_binary && diff.hunks.is_empty() {
        "identical"
    } else {
        "modified"
    };

    Ok(FileBranchDiffResult {
        file_path: rel_slash,
        branch_rev: valid_branch.to_string(),
        branch_oid,
        branch_short_oid,
        source: source_str.to_string(),
        reversed,
        exists_in_branch,
        exists_in_current,
        status: status.into(),
        diff,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub line_no: u32,
    pub oid: String,
    pub short_oid: String,
    pub author: String,
    pub author_time: i64,
    pub summary: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHistoryEntry {
    pub oid: String,
    pub short_oid: String,
    pub author_name: String,
    pub author_email: String,
    pub author_time: i64,
    pub summary: String,
    pub body: String,
    pub file_path: String,
    pub orig_path: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHistoryPage {
    pub entries: Vec<FileHistoryEntry>,
    pub has_more: bool,
}

pub async fn get_file_history(
    runner: &GitRunner,
    repo_path: &Path,
    file_path: &str,
    limit: usize,
    skip: usize,
) -> AppResult<FileHistoryPage> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("File path cannot be empty.".into()));
    }
    let lim = limit.clamp(1, 500);
    // Note: `git log --follow` does not switch pathspecs across skipped rename commits
    // when `--skip` is passed to git, so we fetch up to `skip + lim + 1` and slice in Rust.
    let take = skip.saturating_add(lim).saturating_add(1);

    let out = runner
        .run_args(
            repo_path,
            vec![
                "log".into(),
                "--follow".into(),
                "--name-status".into(),
                "-z".into(),
                format!("-n{take}"),
                "--format=%x1e%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%b".into(),
                "--".into(),
                trimmed.to_string(),
            ],
        )
        .await?;

    let mut entries = Vec::new();
    for raw_rec in out.stdout.split(|b| *b == 0x1e).filter(|r| !r.is_empty()) {
        let parts: Vec<&[u8]> = raw_rec.split(|b| *b == 0).collect();
        if parts.is_empty() {
            continue;
        }
        let header = String::from_utf8_lossy(parts[0]);
        let fields: Vec<&str> = header.splitn(7, '\x1f').collect();
        if fields.len() < 6 {
            continue;
        }

        let status_raw = parts
            .get(1)
            .map(|b| String::from_utf8_lossy(b).trim().to_string())
            .unwrap_or_else(|| "M".into());
        let status_char = status_raw.chars().next().unwrap_or('M').to_string();

        let (resolved_path, orig_path) = if status_char == "R" || status_char == "C" {
            let orig = parts
                .get(2)
                .map(|b| String::from_utf8_lossy(b).to_string())
                .filter(|s| !s.is_empty());
            let new_p = parts
                .get(3)
                .map(|b| String::from_utf8_lossy(b).to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| trimmed.to_string());
            (new_p, orig)
        } else {
            let cur_p = parts
                .get(2)
                .map(|b| String::from_utf8_lossy(b).to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| trimmed.to_string());
            (cur_p, None)
        };

        entries.push(FileHistoryEntry {
            oid: fields[0].to_string(),
            short_oid: fields[1].to_string(),
            author_name: fields[2].to_string(),
            author_email: fields[3].to_string(),
            author_time: fields[4].parse().unwrap_or(0),
            summary: fields[5].to_string(),
            body: fields.get(6).copied().unwrap_or("").trim().to_string(),
            file_path: resolved_path,
            orig_path,
            status: status_char,
        });
    }

    let mut sliced: Vec<FileHistoryEntry> = entries.into_iter().skip(skip).collect();
    let has_more = sliced.len() > lim;
    sliced.truncate(lim);
    Ok(FileHistoryPage {
        entries: sliced,
        has_more,
    })
}

pub async fn get_file_blame(
    runner: &GitRunner,
    repo_path: &Path,
    file_path: &str,
    rev: Option<&str>,
) -> AppResult<Vec<BlameLine>> {
    let mut args = vec!["blame".into(), "--line-porcelain".into()];
    if let Some(r) = rev {
        args.push(r.into());
    }
    args.push("--".into());
    args.push(file_path.into());

    let out = runner.run_args(repo_path, args).await?;
    let text = out.stdout_str();
    let mut result = Vec::new();
    let mut meta_cache: HashMap<String, (String, i64, String)> = HashMap::new();

    let mut cur_oid = String::new();
    let mut cur_line_no = 0u32;
    let mut cur_author = String::new();
    let mut cur_time = 0i64;
    let mut cur_summary = String::new();

    for line in text.lines() {
        if let Some(content) = line.strip_prefix('\t') {
            if let Some((a, t, s)) = meta_cache.get(&cur_oid) {
                if cur_author.is_empty() {
                    cur_author = a.clone();
                }
                if cur_time == 0 {
                    cur_time = *t;
                }
                if cur_summary.is_empty() {
                    cur_summary = s.clone();
                }
            } else {
                meta_cache.insert(
                    cur_oid.clone(),
                    (cur_author.clone(), cur_time, cur_summary.clone()),
                );
            }
            result.push(BlameLine {
                line_no: cur_line_no,
                short_oid: cur_oid.chars().take(7).collect(),
                oid: cur_oid.clone(),
                author: cur_author.clone(),
                author_time: cur_time,
                summary: cur_summary.clone(),
                content: content.to_string(),
            });
            cur_author.clear();
            cur_time = 0;
            cur_summary.clear();
        } else if let Some(a) = line.strip_prefix("author ") {
            cur_author = a.to_string();
        } else if let Some(t) = line.strip_prefix("author-time ") {
            cur_time = t.parse().unwrap_or(0);
        } else if let Some(s) = line.strip_prefix("summary ") {
            cur_summary = s.to_string();
        } else if line.len() >= 40 && line.bytes().take(40).all(|b| b.is_ascii_hexdigit()) {
            let parts: Vec<&str> = line.split_whitespace().collect();
            cur_oid = parts[0].to_string();
            cur_line_no = parts.get(2).and_then(|s| s.parse().ok()).unwrap_or(0);
        }
    }

    Ok(result)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFileEntry {
    pub path: String,
    pub size: u64,
    pub tracked: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingFileContent {
    pub path: String,
    pub content: String,
    pub size: u64,
    pub line_count: usize,
    pub is_binary: bool,
    pub truncated: bool,
}

const MAX_WORKING_FILE_PREVIEW_BYTES: usize = 1024 * 1024; // 1 MiB
const MAX_WORKING_FILE_WRITE_BYTES: usize = 16 * 1024 * 1024; // 16 MiB

fn validate_working_file_path<'a>(file_path: &'a str, forbid_git_dir: bool) -> AppResult<&'a str> {
    let trimmed = file_path.trim();
    if trimmed.is_empty()
        || trimmed.contains('\0')
        || trimmed.contains('\n')
        || trimmed.contains('\r')
    {
        return Err(AppError::InvalidInput("File path cannot be empty".into()));
    }
    let rel = Path::new(trimmed);
    for comp in rel.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::InvalidInput(format!(
                    "Invalid relative file path: {trimmed}"
                )));
            }
            Component::Normal(part) if forbid_git_dir && part.eq_ignore_ascii_case(".git") => {
                return Err(AppError::InvalidInput(format!(
                    "Refusing to modify internal Git metadata: {trimmed}"
                )));
            }
            _ => {}
        }
    }
    Ok(trimmed)
}

pub async fn list_repo_files(
    runner: &GitRunner,
    repo_path: &Path,
) -> AppResult<Vec<RepoFileEntry>> {
    let cached_out = runner
        .run_args(repo_path, vec!["ls-files".into(), "-z".into(), "--cached".into()])
        .await?;
    let others_out = runner
        .run_args(
            repo_path,
            vec![
                "ls-files".into(),
                "-z".into(),
                "--others".into(),
                "--exclude-standard".into(),
            ],
        )
        .await?;

    let mut seen: HashSet<String> = HashSet::new();
    let mut entries: Vec<RepoFileEntry> = Vec::new();

    for (raw, tracked) in [(&cached_out.stdout, true), (&others_out.stdout, false)] {
        for chunk in raw.split(|&b| b == 0) {
            if chunk.is_empty() {
                continue;
            }
            let rel = String::from_utf8_lossy(chunk).to_string();
            if !seen.insert(rel.clone()) {
                continue;
            }
            let full = repo_path.join(&rel);
            let Ok(meta) = std::fs::symlink_metadata(&full) else {
                continue;
            };
            // Skip directories (e.g. submodule gitlinks) and broken entries
            if meta.is_dir() {
                continue;
            }
            entries.push(RepoFileEntry {
                path: rel,
                size: meta.len(),
                tracked,
            });
        }
    }

    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

pub fn read_working_file(repo_path: &Path, file_path: &str) -> AppResult<WorkingFileContent> {
    let trimmed = validate_working_file_path(file_path, false)?;
    let rel = Path::new(trimmed);

    let full = repo_path.join(rel);
    let meta = std::fs::metadata(&full)
        .map_err(|e| AppError::Repo(format!("Cannot read file '{trimmed}': {e}")))?;
    if meta.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Path '{trimmed}' is a directory"
        )));
    }
    let total_size = meta.len();

    let file = std::fs::File::open(&full)
        .map_err(|e| AppError::Repo(format!("Cannot open file '{trimmed}': {e}")))?;
    let mut buf = Vec::with_capacity((total_size as usize).min(MAX_WORKING_FILE_PREVIEW_BYTES + 1));
    file.take((MAX_WORKING_FILE_PREVIEW_BYTES + 1) as u64)
        .read_to_end(&mut buf)?;

    let truncated = buf.len() > MAX_WORKING_FILE_PREVIEW_BYTES;
    if truncated {
        buf.truncate(MAX_WORKING_FILE_PREVIEW_BYTES);
    }

    let sample_len = buf.len().min(8192);
    let is_binary = buf[..sample_len].contains(&0);
    if is_binary {
        return Ok(WorkingFileContent {
            path: trimmed.to_string(),
            content: String::new(),
            size: total_size,
            line_count: 0,
            is_binary: true,
            truncated: false,
        });
    }

    let mut content = String::from_utf8_lossy(&buf).into_owned();
    if truncated {
        if let Some(pos) = content.rfind('\n') {
            content.truncate(pos);
        }
    }
    let line_count = if content.is_empty() {
        0
    } else {
        content.lines().count()
    };

    Ok(WorkingFileContent {
        path: trimmed.to_string(),
        content,
        size: total_size,
        line_count,
        is_binary: false,
        truncated,
    })
}

pub fn write_working_file(
    repo_path: &Path,
    file_path: &str,
    content: &str,
) -> AppResult<WorkingFileContent> {
    let trimmed = validate_working_file_path(file_path, true)?;
    if content.len() > MAX_WORKING_FILE_WRITE_BYTES {
        return Err(AppError::InvalidInput(
            "File content exceeds the 16 MB inline save limit".into(),
        ));
    }

    let full = repo_path.join(trimmed);
    let meta = std::fs::metadata(&full)
        .map_err(|e| AppError::Repo(format!("Cannot access file '{trimmed}': {e}")))?;
    if meta.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Path '{trimmed}' is a directory"
        )));
    }

    let canon_repo = std::fs::canonicalize(repo_path)
        .map_err(|e| AppError::Repo(format!("Cannot resolve repository path: {e}")))?;
    let canon_file = std::fs::canonicalize(&full)
        .map_err(|e| AppError::Repo(format!("Cannot resolve file path '{trimmed}': {e}")))?;
    if !canon_file.starts_with(&canon_repo) {
        return Err(AppError::InvalidInput(format!(
            "Refusing to write outside repository: {trimmed}"
        )));
    }

    std::fs::write(&full, content.as_bytes())
        .map_err(|e| AppError::Repo(format!("Cannot write file '{trimmed}': {e}")))?;

    let line_count = if content.is_empty() {
        0
    } else {
        content.lines().count()
    };

    Ok(WorkingFileContent {
        path: trimmed.to_string(),
        content: content.to_string(),
        size: content.len() as u64,
        line_count,
        is_binary: false,
        truncated: false,
    })
}

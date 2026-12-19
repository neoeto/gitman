use crate::error::{AppError, AppResult};
use crate::git::graph::{GraphLayout, GraphRow, RawCommit, RefBadge};
use crate::git::runner::GitRunner;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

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
            args.push(format!("--grep={trimmed}"));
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
pub struct BlameLine {
    pub line_no: u32,
    pub oid: String,
    pub short_oid: String,
    pub author: String,
    pub author_time: i64,
    pub summary: String,
    pub content: String,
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

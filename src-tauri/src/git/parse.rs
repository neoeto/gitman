use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusEntry {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orig_path: Option<String>,
    /// Index status char (M/A/D/R/C/T/U/. or ?)
    pub index_status: char,
    /// Worktree status char (M/A/D/R/C/T/U/. or ?)
    pub worktree_status: char,
    /// Conflict code e.g. "UU", "UD", "DU", "AA", "DD", "AU", "UA"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict_code: Option<String>,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
    pub conflicted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RepoStatus {
    pub branch: Option<String>,
    pub head_oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub detached: bool,
    pub staged: Vec<StatusEntry>,
    pub unstaged: Vec<StatusEntry>,
    pub untracked: Vec<StatusEntry>,
    pub conflicted: Vec<StatusEntry>,
}

/// Strictly parse `git status --porcelain=v2 -z --branch --untracked-files=all`
pub fn parse_status_v2_z(raw: &[u8]) -> RepoStatus {
    let mut status = RepoStatus::default();
    let tokens: Vec<&[u8]> = raw.split(|b| *b == 0).filter(|s| !s.is_empty()).collect();
    let mut i = 0;

    while i < tokens.len() {
        let line = String::from_utf8_lossy(tokens[i]);
        i += 1;

        if let Some(rest) = line.strip_prefix("# branch.oid ") {
            if rest != "(initial)" {
                status.head_oid = Some(rest.to_string());
            }
        } else if let Some(rest) = line.strip_prefix("# branch.head ") {
            if rest == "(detached)" {
                status.detached = true;
                status.branch = None;
            } else {
                status.branch = Some(rest.to_string());
            }
        } else if let Some(rest) = line.strip_prefix("# branch.upstream ") {
            status.upstream = Some(rest.to_string());
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for part in rest.split_whitespace() {
                if let Some(a) = part.strip_prefix('+') {
                    status.ahead = a.parse().unwrap_or(0);
                } else if let Some(b) = part.strip_prefix('-') {
                    status.behind = b.parse().unwrap_or(0);
                }
            }
        } else if let Some(rest) = line.strip_prefix("1 ") {
            // Ordinary changed entry: 1 XY sub mH mI mW hH hI path
            let fields: Vec<&str> = rest.splitn(8, ' ').collect();
            if fields.len() == 8 {
                let xy: Vec<char> = fields[0].chars().collect();
                let x = *xy.first().unwrap_or(&'.');
                let y = *xy.get(1).unwrap_or(&'.');
                let path = fields[7].to_string();
                let entry = StatusEntry {
                    path,
                    orig_path: None,
                    index_status: x,
                    worktree_status: y,
                    conflict_code: None,
                    staged: x != '.',
                    unstaged: y != '.',
                    untracked: false,
                    conflicted: false,
                };
                if entry.staged {
                    status.staged.push(entry.clone());
                }
                if entry.unstaged {
                    status.unstaged.push(entry);
                }
            }
        } else if let Some(rest) = line.strip_prefix("2 ") {
            // Renamed/copied entry: 2 XY sub mH mI mW hH hI Xscore path\0origPath
            let fields: Vec<&str> = rest.splitn(9, ' ').collect();
            let orig_path = if i < tokens.len() {
                let p = String::from_utf8_lossy(tokens[i]).to_string();
                i += 1;
                Some(p)
            } else {
                None
            };
            if fields.len() == 9 {
                let xy: Vec<char> = fields[0].chars().collect();
                let x = *xy.first().unwrap_or(&'.');
                let y = *xy.get(1).unwrap_or(&'.');
                let entry = StatusEntry {
                    path: fields[8].to_string(),
                    orig_path,
                    index_status: x,
                    worktree_status: y,
                    conflict_code: None,
                    staged: x != '.',
                    unstaged: y != '.',
                    untracked: false,
                    conflicted: false,
                };
                if entry.staged {
                    status.staged.push(entry.clone());
                }
                if entry.unstaged {
                    status.unstaged.push(entry);
                }
            }
        } else if let Some(rest) = line.strip_prefix("u ") {
            // Unmerged entry: u XY sub m1 m2 m3 mW h1 h2 h3 path
            let fields: Vec<&str> = rest.splitn(10, ' ').collect();
            if fields.len() == 10 {
                let xy = fields[0].to_string();
                let chars: Vec<char> = xy.chars().collect();
                let x = *chars.first().unwrap_or(&'U');
                let y = *chars.get(1).unwrap_or(&'U');
                status.conflicted.push(StatusEntry {
                    path: fields[9].to_string(),
                    orig_path: None,
                    index_status: x,
                    worktree_status: y,
                    conflict_code: Some(xy),
                    staged: false,
                    unstaged: false,
                    untracked: false,
                    conflicted: true,
                });
            }
        } else if let Some(path) = line.strip_prefix("? ") {
            status.untracked.push(StatusEntry {
                path: path.to_string(),
                orig_path: None,
                index_status: '?',
                worktree_status: '?',
                conflict_code: None,
                staged: false,
                unstaged: false,
                untracked: true,
                conflicted: false,
            });
        }
    }

    status
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub head_oid: String,
    pub branch: Option<String>,
    pub detached: bool,
    pub bare: bool,
    pub locked: bool,
    pub lock_reason: Option<String>,
    pub prunable: bool,
    pub prune_reason: Option<String>,
    pub is_main: bool,
    #[serde(default)]
    pub exists: bool,
    #[serde(default)]
    pub dirty_count: usize,
    #[serde(default)]
    pub conflict_count: usize,
}

/// Strictly parse `git worktree list --porcelain -z`
pub fn parse_worktree_list_z(raw: &[u8]) -> Vec<WorktreeInfo> {
    let mut items = Vec::new();
    let mut current: Option<WorktreeInfo> = None;

    for token in raw.split(|b| *b == 0) {
        if token.is_empty() {
            if let Some(wt) = current.take() {
                items.push(wt);
            }
            continue;
        }
        let s = String::from_utf8_lossy(token);
        if let Some(path) = s.strip_prefix("worktree ") {
            if let Some(wt) = current.take() {
                items.push(wt);
            }
            let exists = std::path::Path::new(path).exists();
            current = Some(WorktreeInfo {
                path: path.to_string(),
                head_oid: String::new(),
                branch: None,
                detached: false,
                bare: false,
                locked: false,
                lock_reason: None,
                prunable: false,
                prune_reason: None,
                is_main: items.is_empty(),
                exists,
                dirty_count: 0,
                conflict_count: 0,
            });
        } else if let Some(ref mut wt) = current {
            if let Some(head) = s.strip_prefix("HEAD ") {
                wt.head_oid = head.to_string();
            } else if let Some(b) = s.strip_prefix("branch ") {
                wt.branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_string());
            } else if s == "detached" {
                wt.detached = true;
            } else if s == "bare" {
                wt.bare = true;
            } else if s == "locked" {
                wt.locked = true;
            } else if let Some(reason) = s.strip_prefix("locked ") {
                wt.locked = true;
                wt.lock_reason = Some(reason.to_string());
            } else if s == "prunable" {
                wt.prunable = true;
            } else if let Some(reason) = s.strip_prefix("prunable ") {
                wt.prunable = true;
                wt.prune_reason = Some(reason.to_string());
            }
        }
    }

    if let Some(wt) = current.take() {
        items.push(wt);
    }

    items
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefItem {
    pub full_name: String,
    pub name: String,
    pub kind: String, // "local" | "remote" | "tag"
    pub oid: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub is_head: bool,
    pub checked_out_in: Option<String>,
    pub commit_time: i64,
    pub summary: String,
}

/// Format expected:
/// `%(refname)%x1f%(objectname)%x1f%(upstream:short)%x1f%(upstream:track)%x1f%(HEAD)%x1f%(committerdate:unix)%x1f%(contents:subject)%x00`
pub fn parse_refs_z(raw: &[u8]) -> Vec<RefItem> {
    let mut out = Vec::new();
    for rec in raw.split(|b| *b == 0) {
        if rec.is_empty() {
            continue;
        }
        let s = String::from_utf8_lossy(rec);
        let fields: Vec<&str> = s.trim_start_matches('\n').split('\x1f').collect();
        if fields.len() < 7 {
            continue;
        }
        let full_name = fields[0].to_string();
        let (kind, name) = if let Some(n) = full_name.strip_prefix("refs/heads/") {
            ("local".to_string(), n.to_string())
        } else if let Some(n) = full_name.strip_prefix("refs/remotes/") {
            if n.ends_with("/HEAD") {
                continue;
            }
            ("remote".to_string(), n.to_string())
        } else if let Some(n) = full_name.strip_prefix("refs/tags/") {
            ("tag".to_string(), n.to_string())
        } else {
            continue;
        };

        let (ahead, behind) = parse_track_counts(fields[3]);
        out.push(RefItem {
            full_name,
            name,
            kind,
            oid: fields[1].to_string(),
            upstream: if fields[2].is_empty() {
                None
            } else {
                Some(fields[2].to_string())
            },
            ahead,
            behind,
            is_head: fields[4].trim() == "*",
            checked_out_in: None,
            commit_time: fields[5].parse().unwrap_or(0),
            summary: fields[6].to_string(),
        });
    }
    out
}

fn parse_track_counts(track: &str) -> (u32, u32) {
    let mut ahead = 0;
    let mut behind = 0;
    let inner = track.trim().trim_start_matches('[').trim_end_matches(']');
    for part in inner.split(',') {
        let p = part.trim();
        if let Some(a) = p.strip_prefix("ahead ") {
            ahead = a.parse().unwrap_or(0);
        } else if let Some(b) = p.strip_prefix("behind ") {
            behind = b.parse().unwrap_or(0);
        }
    }
    (ahead, behind)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StashItem {
    pub index: usize,
    pub ref_name: String,
    pub oid: String,
    pub message: String,
    pub author_time: i64,
}

pub fn parse_stash_z(raw: &[u8]) -> Vec<StashItem> {
    let mut out = Vec::new();
    for (idx, rec) in raw.split(|b| *b == 0).filter(|r| !r.is_empty()).enumerate() {
        let s = String::from_utf8_lossy(rec);
        let fields: Vec<&str> = s.trim_start_matches('\n').split('\x1f').collect();
        if fields.len() < 4 {
            continue;
        }
        out.push(StashItem {
            index: idx,
            ref_name: fields[0].to_string(),
            oid: fields[1].to_string(),
            author_time: fields[2].parse().unwrap_or(0),
            message: fields[3].to_string(),
        });
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReflogEntry {
    pub selector: String,
    pub oid: String,
    pub short_oid: String,
    pub action: String,
    pub message: String,
    pub author_name: String,
    pub time: i64,
}

pub fn parse_reflog_z(raw: &[u8]) -> Vec<ReflogEntry> {
    let mut out = Vec::new();
    for rec in raw.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let s = String::from_utf8_lossy(rec);
        let fields: Vec<&str> = s.trim_start_matches('\n').split('\x1f').collect();
        if fields.len() < 6 {
            continue;
        }
        let message = fields[3].to_string();
        let action = message
            .split(':')
            .next()
            .unwrap_or("unknown")
            .trim()
            .to_string();
        out.push(ReflogEntry {
            selector: fields[0].to_string(),
            oid: fields[1].to_string(),
            short_oid: fields[2].to_string(),
            action,
            message,
            author_name: fields[4].to_string(),
            time: fields[5].parse().unwrap_or(0),
        });
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: String, // "context" | "add" | "del" | "meta"
    pub old_no: Option<u32>,
    pub new_no: Option<u32>,
    pub content: String,
    pub no_newline: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub header: String,
    pub old_start: u32,
    pub old_count: u32,
    pub new_start: u32,
    pub new_count: u32,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedDiff {
    pub file_path: String,
    pub is_binary: bool,
    pub truncated: bool,
    pub additions: usize,
    pub deletions: usize,
    pub file_header: Vec<String>,
    pub hunks: Vec<DiffHunk>,
    pub raw_diff: String,
}

const MAX_DIFF_BYTES: usize = 1_000_000;
const MAX_DIFF_LINES: usize = 10_000;

pub fn parse_unified_diff(file_path: &str, raw: &str) -> ParsedDiff {
    let truncated = raw.len() > MAX_DIFF_BYTES;
    let slice = if truncated {
        let mut end = MAX_DIFF_BYTES;
        while end > 0 && !raw.is_char_boundary(end) {
            end -= 1;
        }
        &raw[..end]
    } else {
        raw
    };

    let mut is_binary = false;
    let mut additions = 0;
    let mut deletions = 0;
    let mut file_header = Vec::new();
    let mut hunks: Vec<DiffHunk> = Vec::new();
    let mut current_hunk: Option<DiffHunk> = None;
    let mut old_no = 0u32;
    let mut new_no = 0u32;
    let mut total_lines = 0usize;

    for line in slice.lines() {
        total_lines += 1;
        if total_lines > MAX_DIFF_LINES {
            if let Some(h) = current_hunk.take() {
                hunks.push(h);
            }
            return ParsedDiff {
                file_path: file_path.to_string(),
                is_binary,
                truncated: true,
                additions,
                deletions,
                file_header,
                hunks,
                raw_diff: String::new(),
            };
        }

        if line.starts_with("Binary files ") || line.starts_with("GIT binary patch") {
            is_binary = true;
            file_header.push(line.to_string());
            continue;
        }

        if line.starts_with("@@ ") {
            if let Some(h) = current_hunk.take() {
                hunks.push(h);
            }
            let (os, oc, ns, nc) = parse_hunk_header(line);
            old_no = os;
            new_no = ns;
            current_hunk = Some(DiffHunk {
                header: line.to_string(),
                old_start: os,
                old_count: oc,
                new_start: ns,
                new_count: nc,
                lines: Vec::new(),
            });
            continue;
        }

        if let Some(ref mut h) = current_hunk {
            if let Some(content) = line.strip_prefix('+') {
                additions += 1;
                h.lines.push(DiffLine {
                    kind: "add".into(),
                    old_no: None,
                    new_no: Some(new_no),
                    content: content.to_string(),
                    no_newline: false,
                });
                new_no += 1;
            } else if let Some(content) = line.strip_prefix('-') {
                deletions += 1;
                h.lines.push(DiffLine {
                    kind: "del".into(),
                    old_no: Some(old_no),
                    new_no: None,
                    content: content.to_string(),
                    no_newline: false,
                });
                old_no += 1;
            } else if let Some(content) = line.strip_prefix(' ') {
                h.lines.push(DiffLine {
                    kind: "context".into(),
                    old_no: Some(old_no),
                    new_no: Some(new_no),
                    content: content.to_string(),
                    no_newline: false,
                });
                old_no += 1;
                new_no += 1;
            } else if line.starts_with("\\ No newline") {
                if let Some(last) = h.lines.last_mut() {
                    last.no_newline = true;
                }
            }
        } else {
            file_header.push(line.to_string());
        }
    }

    if let Some(h) = current_hunk.take() {
        hunks.push(h);
    }

    ParsedDiff {
        file_path: file_path.to_string(),
        is_binary,
        truncated,
        additions,
        deletions,
        file_header,
        hunks,
        raw_diff: if truncated {
            String::new()
        } else {
            slice.to_string()
        },
    }
}

fn parse_hunk_header(header: &str) -> (u32, u32, u32, u32) {
    // @@ -oldStart,oldCount +newStart,newCount @@
    let parts: Vec<&str> = header.split_whitespace().collect();
    let parse_range = |tok: Option<&&str>, prefix: char| -> (u32, u32) {
        let Some(t) = tok else { return (1, 1) };
        let stripped = t.trim_start_matches(prefix);
        if let Some((a, b)) = stripped.split_once(',') {
            (a.parse().unwrap_or(1), b.parse().unwrap_or(1))
        } else {
            (stripped.parse().unwrap_or(1), 1)
        }
    };
    let (os, oc) = parse_range(parts.get(1), '-');
    let (ns, nc) = parse_range(parts.get(2), '+');
    (os, oc, ns, nc)
}

/// Build a valid patch for staging/unstaging selected lines inside a single hunk.
/// `selected_indices`: indices into `hunk.lines`.
pub fn build_partial_patch(
    file_header: &[String],
    hunk: &DiffHunk,
    selected_indices: &[usize],
    reverse: bool,
) -> Option<String> {
    let mut header_lines: Vec<String> = Vec::new();
    for h in file_header {
        if h.starts_with("diff --git")
            || h.starts_with("index ")
            || h.starts_with("old mode")
            || h.starts_with("new mode")
            || h.starts_with("new file mode")
            || h.starts_with("deleted file mode")
            || h.starts_with("--- ")
            || h.starts_with("+++ ")
        {
            header_lines.push(h.clone());
        }
    }
    if !header_lines.iter().any(|l| l.starts_with("--- ")) {
        return None;
    }

    let sel: std::collections::HashSet<usize> = selected_indices.iter().copied().collect();
    let mut body = Vec::new();
    let mut old_count = 0u32;
    let mut new_count = 0u32;
    let mut changed = false;

    for (idx, line) in hunk.lines.iter().enumerate() {
        let picked = sel.is_empty() || sel.contains(&idx);
        match line.kind.as_str() {
            "context" => {
                body.push(format!(" {}", line.content));
                old_count += 1;
                new_count += 1;
            }
            "add" => {
                if picked {
                    body.push(format!("+{}", line.content));
                    new_count += 1;
                    changed = true;
                } else if reverse {
                    // When unstaging/discarding, unselected additions remain in base (context)
                    body.push(format!(" {}", line.content));
                    old_count += 1;
                    new_count += 1;
                }
            }
            "del" => {
                if picked {
                    body.push(format!("-{}", line.content));
                    old_count += 1;
                    changed = true;
                } else if !reverse {
                    // When staging, unselected deletions stay as context
                    body.push(format!(" {}", line.content));
                    old_count += 1;
                    new_count += 1;
                }
            }
            _ => continue,
        }
        if line.no_newline && (line.kind == "context" || picked || (line.kind == "add" && reverse) || (line.kind == "del" && !reverse)) {
            body.push("\\ No newline at end of file".to_string());
        }
    }

    if !changed {
        return None;
    }

    let hunk_header = format!(
        "@@ -{},{} +{},{} @@",
        hunk.old_start, old_count, hunk.new_start, new_count
    );
    let mut out = String::new();
    for h in header_lines {
        out.push_str(&h);
        out.push('\n');
    }
    out.push_str(&hunk_header);
    out.push('\n');
    for b in body {
        out.push_str(&b);
        out.push('\n');
    }
    Some(out)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompareFileChange {
    pub status: String,
    pub path: String,
    pub orig_path: Option<String>,
    pub additions: usize,
    pub deletions: usize,
    pub is_binary: bool,
}

/// Strictly parse `git diff --name-status -M -z` output.
pub fn parse_name_status_z(raw: &[u8]) -> Vec<(String, String, Option<String>)> {
    let tokens: Vec<&[u8]> = raw.split(|b| *b == 0).filter(|s| !s.is_empty()).collect();
    let mut out = Vec::new();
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
            let status = code.chars().next().unwrap_or('R').to_string();
            out.push((status, path, orig));
        } else if let Some(p) = tokens.get(i) {
            i += 1;
            let status = code.chars().next().map(|c| c.to_string()).unwrap_or(code);
            out.push((status, String::from_utf8_lossy(p).to_string(), None));
        }
    }
    out
}

/// Strictly parse `git diff --numstat -M -z` output.
/// Returns map keyed by `(orig_path, path)` -> `(additions, deletions, is_binary)`.
pub fn parse_numstat_z(
    raw: &[u8],
) -> std::collections::HashMap<(Option<String>, String), (usize, usize, bool)> {
    let mut map = std::collections::HashMap::new();
    let tokens: Vec<&[u8]> = raw.split(|b| *b == 0).collect();
    let mut i = 0;
    while i < tokens.len() {
        if tokens[i].is_empty() {
            i += 1;
            continue;
        }
        let rec = String::from_utf8_lossy(tokens[i]);
        i += 1;
        let parts: Vec<&str> = rec.splitn(3, '\t').collect();
        if parts.len() < 3 {
            continue;
        }
        let is_binary = parts[0] == "-" && parts[1] == "-";
        let additions = if is_binary { 0 } else { parts[0].parse().unwrap_or(0) };
        let deletions = if is_binary { 0 } else { parts[1].parse().unwrap_or(0) };
        if parts[2].is_empty() {
            // Rename/copy entry in --numstat -z: "<add>\t<del>\t\0<orig>\0<new>\0"
            let orig = tokens.get(i).map(|b| String::from_utf8_lossy(b).to_string());
            let path = tokens
                .get(i + 1)
                .map(|b| String::from_utf8_lossy(b).to_string())
                .unwrap_or_default();
            i += 2;
            if !path.is_empty() {
                map.insert((orig, path), (additions, deletions, is_binary));
            }
        } else {
            let path = parts[2].to_string();
            map.insert((None, path), (additions, deletions, is_binary));
        }
    }
    map
}

pub fn merge_compare_files(name_status_raw: &[u8], numstat_raw: &[u8]) -> Vec<CompareFileChange> {
    let statuses = parse_name_status_z(name_status_raw);
    let numstats = parse_numstat_z(numstat_raw);
    statuses
        .into_iter()
        .map(|(status, path, orig_path)| {
            let stats = numstats
                .get(&(orig_path.clone(), path.clone()))
                .or_else(|| numstats.get(&(None, path.clone())))
                .copied()
                .unwrap_or((0, 0, false));
            CompareFileChange {
                status,
                path,
                orig_path,
                additions: stats.0,
                deletions: stats.1,
                is_binary: stats.2,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_status_with_unicode_and_rename() {
        let raw = b"# branch.oid abcdef\0# branch.head feature/ui\0# branch.upstream origin/feature/ui\0# branch.ab +2 -1\01 .M N... 100644 100644 100644 h1 h2 src/\xe4\xb8\xad\xe6\x96\x87 file.ts\02 R. N... 100644 100644 100644 h1 h2 R100 new name.ts\0old name.ts\0u UU N... 100644 100644 100644 100644 h1 h2 h3 conflict.rs\0? untracked.md\0";
        let st = parse_status_v2_z(raw);
        assert_eq!(st.branch.as_deref(), Some("feature/ui"));
        assert_eq!(st.ahead, 2);
        assert_eq!(st.behind, 1);
        assert_eq!(st.unstaged.len(), 1);
        assert_eq!(st.unstaged[0].path, "src/中文 file.ts");
        assert_eq!(st.staged.len(), 1);
        assert_eq!(st.staged[0].orig_path.as_deref(), Some("old name.ts"));
        assert_eq!(st.conflicted.len(), 1);
        assert_eq!(st.conflicted[0].conflict_code.as_deref(), Some("UU"));
        assert_eq!(st.untracked.len(), 1);
    }

    #[test]
    fn parses_worktree_porcelain() {
        let raw = b"worktree /tmp/repo\0HEAD 1111\0branch refs/heads/main\0\0worktree /tmp/repo-wt\0HEAD 2222\0branch refs/heads/feat\0locked working on bug\0\0worktree /tmp/repo-gone\0HEAD 3333\0detached\0prunable gitdir missing\0\0";
        let wts = parse_worktree_list_z(raw);
        assert_eq!(wts.len(), 3);
        assert!(wts[0].is_main);
        assert_eq!(wts[0].branch.as_deref(), Some("main"));
        assert!(wts[1].locked);
        assert_eq!(wts[1].lock_reason.as_deref(), Some("working on bug"));
        assert!(wts[2].detached && wts[2].prunable);
    }

    #[test]
    fn builds_partial_stage_patch() {
        let raw = "diff --git a/a.txt b/a.txt\nindex 111..222 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,4 @@\n line1\n-line2\n+line2-mod\n+line3-new\n line4\n";
        let parsed = parse_unified_diff("a.txt", raw);
        assert_eq!(parsed.hunks.len(), 1);
        // Select only +line3-new (index 3)
        let patch = build_partial_patch(&parsed.file_header, &parsed.hunks[0], &[3], false).unwrap();
        assert!(patch.contains("@@ -1,3 +1,4 @@"));
        assert!(patch.contains(" line2\n"));
        assert!(patch.contains("+line3-new\n"));
        assert!(!patch.contains("+line2-mod"));
    }

    #[test]
    fn parses_compare_name_status_and_numstat_with_renames_unicode_binary() {
        let ns = b"M\0src/\xe4\xb8\xad\xe6\x96\x87 file.ts\0R095\0old/name.rs\0new/name.rs\0A\0assets/logo.png\0D\0obsolete.txt\0";
        let num = b"12\t4\tsrc/\xe4\xb8\xad\xe6\x96\x87 file.ts\03\t1\t\0old/name.rs\0new/name.rs\0-\t-\tassets/logo.png\00\t20\tobsolete.txt\0";
        let files = merge_compare_files(ns, num);
        assert_eq!(files.len(), 4);

        assert_eq!(files[0].status, "M");
        assert_eq!(files[0].path, "src/中文 file.ts");
        assert_eq!(files[0].additions, 12);
        assert_eq!(files[0].deletions, 4);
        assert!(!files[0].is_binary);

        assert_eq!(files[1].status, "R");
        assert_eq!(files[1].orig_path.as_deref(), Some("old/name.rs"));
        assert_eq!(files[1].path, "new/name.rs");
        assert_eq!(files[1].additions, 3);
        assert_eq!(files[1].deletions, 1);

        assert_eq!(files[2].status, "A");
        assert_eq!(files[2].path, "assets/logo.png");
        assert!(files[2].is_binary);
        assert_eq!(files[2].additions, 0);
        assert_eq!(files[2].deletions, 0);

        assert_eq!(files[3].status, "D");
        assert_eq!(files[3].path, "obsolete.txt");
        assert_eq!(files[3].deletions, 20);
    }
}

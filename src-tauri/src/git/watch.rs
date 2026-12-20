use notify::RecursiveMode;
use notify_debouncer_mini::new_debouncer;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub struct RepoWatcher {
    _debouncer: notify_debouncer_mini::Debouncer<notify::RecommendedWatcher>,
    pub path: PathBuf,
    pub common_dir: PathBuf,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoChangedEvent {
    pub path: String,
    pub refs_changed: bool,
    pub status_changed: bool,
    pub worktrees_changed: bool,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct ChangeFlags {
    refs_changed: bool,
    status_changed: bool,
    worktrees_changed: bool,
}

impl ChangeFlags {
    fn merge(&mut self, other: Self) {
        self.refs_changed |= other.refs_changed;
        self.status_changed |= other.status_changed;
        self.worktrees_changed |= other.worktrees_changed;
    }

    fn any(self) -> bool {
        self.refs_changed || self.status_changed || self.worktrees_changed
    }
}

impl RepoWatcher {
    pub fn start(app: AppHandle, repo_path: PathBuf, common_dir: PathBuf) -> Option<Self> {
        let emitted_path = repo_path.to_string_lossy().to_string();
        let watch_root = repo_path.clone();
        let common_dir_clone = common_dir.clone();

        let watch_root_norms = collect_normalized_variants(&watch_root);
        let common_dir_norms = collect_normalized_variants(&common_dir);

        let mut debouncer = new_debouncer(
            Duration::from_millis(320),
            move |res: Result<Vec<notify_debouncer_mini::DebouncedEvent>, notify::Error>| {
                let Ok(events) = res else { return };
                let mut acc = ChangeFlags::default();

                for ev in events {
                    let s = ev.path.to_string_lossy();
                    let flags = classify_watch_path(&s, &watch_root_norms, &common_dir_norms);
                    acc.merge(flags);
                }

                if acc.any() {
                    let _ = app.emit(
                        "repo-changed",
                        RepoChangedEvent {
                            path: emitted_path.clone(),
                            refs_changed: acc.refs_changed,
                            status_changed: acc.status_changed,
                            worktrees_changed: acc.worktrees_changed,
                        },
                    );
                }
            },
        )
        .ok()?;

        let _ = debouncer
            .watcher()
            .watch(Path::new(&watch_root), RecursiveMode::Recursive);

        let default_git_dir = watch_root.join(".git");
        let is_same_git_dir = same_normalized_path(&common_dir, &default_git_dir);
        if !is_same_git_dir && common_dir.exists() {
            let _ = debouncer
                .watcher()
                .watch(&common_dir, RecursiveMode::Recursive);
        }

        Some(Self {
            _debouncer: debouncer,
            path: repo_path,
            common_dir: common_dir_clone,
        })
    }
}

/// Normalizes a path string to forward slashes without trailing slash or Windows `\\?\` prefix.
fn normalize_path_str(raw: &str) -> String {
    let mut s = raw.replace('\\', "/");
    if let Some(rest) = s.strip_prefix("//?/UNC/") {
        s = format!("//{rest}");
    } else if let Some(rest) = s.strip_prefix("//?/") {
        s = rest.to_string();
    }
    while s.len() > 1 && s.ends_with('/') {
        // Keep drive root like "C:/"
        if s.len() == 3 && s.as_bytes()[1] == b':' {
            break;
        }
        s.pop();
    }
    s
}

fn collect_normalized_variants(path: &Path) -> Vec<String> {
    let mut variants = Vec::with_capacity(2);
    let primary = normalize_path_str(&path.to_string_lossy());
    variants.push(primary);
    if let Ok(canon) = std::fs::canonicalize(path) {
        let canon_norm = normalize_path_str(&canon.to_string_lossy());
        if !variants.iter().any(|v| path_eq(v, &canon_norm)) {
            variants.push(canon_norm);
        }
    }
    variants
}

fn same_normalized_path(a: &Path, b: &Path) -> bool {
    let a_vars = collect_normalized_variants(a);
    let b_vars = collect_normalized_variants(b);
    a_vars
        .iter()
        .any(|av| b_vars.iter().any(|bv| path_eq(av, bv)))
}

fn is_windows_style_path(s: &str) -> bool {
    (s.len() >= 2 && s.as_bytes()[1] == b':' && s.as_bytes()[0].is_ascii_alphabetic())
        || s.starts_with("//")
}

fn path_eq(a: &str, b: &str) -> bool {
    if is_windows_style_path(a) || is_windows_style_path(b) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

/// Strips `prefix` from normalized `path`, returning:
/// - `Some("")` if `path` equals `prefix`
/// - `Some(rel)` (without leading `/`) if `path` is strictly inside `prefix`
/// - `None` otherwise
fn strip_normalized_prefix<'a>(path: &'a str, prefix: &str) -> Option<&'a str> {
    if path_eq(path, prefix) {
        return Some("");
    }
    let prefix_len = prefix.len();
    if path.len() <= prefix_len || !path.is_char_boundary(prefix_len) {
        return None;
    }
    let head = &path[..prefix_len];
    if !path_eq(head, prefix) {
        return None;
    }
    let tail = &path[prefix_len..];
    if prefix.ends_with('/') {
        Some(tail)
    } else {
        tail.strip_prefix('/')
    }
}

fn strip_any_prefix<'a>(path: &'a str, prefixes: &[String]) -> Option<&'a str> {
    for p in prefixes {
        if let Some(rel) = strip_normalized_prefix(path, p) {
            return Some(rel);
        }
    }
    None
}

fn is_temp_or_lock_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".lock") || lower.ends_with(".tmp") || lower.starts_with("tmp_")
}

/// Classifies a path relative to a `.git` directory (or `common_dir`) using an allowlist of
/// meaningful Git state files.
///
/// On Windows, `ReadDirectoryChangesW` emits `FILE_ACTION_MODIFIED` on parent directories
/// (such as `.git` itself or `.git/fsmonitor--daemon/cookies`) whenever any child file
/// (like `.git/index.lock` or a `git fsmonitor--daemon` cookie) is created or deleted.
/// Using an explicit allowlist prevents internal Git housekeeping from triggering infinite
/// refresh loops.
fn classify_git_dir_relative(rel: &str) -> ChangeFlags {
    if rel.is_empty() {
        // The `.git` / `common_dir` directory itself
        return ChangeFlags::default();
    }

    let parts: Vec<&str> = rel.split('/').filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return ChangeFlags::default();
    }

    if let Some(last) = parts.last() {
        if is_temp_or_lock_name(last) {
            return ChangeFlags::default();
        }
    }

    // Explicitly ignore noisy internal git directories at any nesting depth
    for seg in &parts {
        if seg.eq_ignore_ascii_case("objects")
            || seg.eq_ignore_ascii_case("fsmonitor--daemon")
            || seg.eq_ignore_ascii_case("logs")
            || seg.eq_ignore_ascii_case("hooks")
            || seg.eq_ignore_ascii_case("rr-cache")
        {
            return ChangeFlags::default();
        }
    }

    let first = parts[0];

    // Direct top-level git metadata files
    if parts.len() == 1 {
        if first.eq_ignore_ascii_case("HEAD") || first.eq_ignore_ascii_case("packed-refs") {
            return ChangeFlags {
                refs_changed: true,
                status_changed: true,
                worktrees_changed: false,
            };
        }
        if first.eq_ignore_ascii_case("config") {
            return ChangeFlags {
                refs_changed: true,
                status_changed: true,
                worktrees_changed: false,
            };
        }
        if first.eq_ignore_ascii_case("index")
            || first.eq_ignore_ascii_case("MERGE_HEAD")
            || first.eq_ignore_ascii_case("CHERRY_PICK_HEAD")
            || first.eq_ignore_ascii_case("REVERT_HEAD")
            || first.eq_ignore_ascii_case("BISECT_START")
            || first.eq_ignore_ascii_case("BISECT_LOG")
        {
            return ChangeFlags {
                refs_changed: false,
                status_changed: true,
                worktrees_changed: false,
            };
        }
        // Ignore bare directories (e.g. "refs", "worktrees", "modules") and transient files
        // like COMMIT_EDITMSG, FETCH_HEAD, ORIG_HEAD, AUTO_MERGE, gc.pid, etc.
        return ChangeFlags::default();
    }

    // `refs/...`
    if first.eq_ignore_ascii_case("refs") {
        return ChangeFlags {
            refs_changed: true,
            status_changed: true,
            worktrees_changed: false,
        };
    }

    // `rebase-merge/...` or `rebase-apply/...`
    if first.eq_ignore_ascii_case("rebase-merge") || first.eq_ignore_ascii_case("rebase-apply") {
        return ChangeFlags {
            refs_changed: false,
            status_changed: true,
            worktrees_changed: false,
        };
    }

    // `info/exclude`
    if first.eq_ignore_ascii_case("info") && parts[1].eq_ignore_ascii_case("exclude") {
        return ChangeFlags {
            refs_changed: false,
            status_changed: true,
            worktrees_changed: false,
        };
    }

    // `worktrees/<name>/<subpath...>`
    if first.eq_ignore_ascii_case("worktrees") {
        if parts.len() < 3 {
            // Bare `worktrees/<name>` directory modification (often triggered on Windows by
            // `index.lock` or `fsmonitor--daemon` inside that worktree). Actual worktree
            // creation/removal always touches `gitdir` / `HEAD`.
            return ChangeFlags::default();
        }
        let sub = &parts[2..];
        let sub_first = sub[0];
        if sub.len() == 1
            && (sub_first.eq_ignore_ascii_case("gitdir")
                || sub_first.eq_ignore_ascii_case("locked"))
        {
            return ChangeFlags {
                refs_changed: true,
                status_changed: true,
                worktrees_changed: true,
            };
        }
        if sub.len() == 1 && sub_first.eq_ignore_ascii_case("HEAD") {
            return ChangeFlags {
                refs_changed: true,
                status_changed: true,
                worktrees_changed: true,
            };
        }
        if sub_first.eq_ignore_ascii_case("index")
            || sub_first.eq_ignore_ascii_case("MERGE_HEAD")
            || sub_first.eq_ignore_ascii_case("CHERRY_PICK_HEAD")
            || sub_first.eq_ignore_ascii_case("REVERT_HEAD")
            || sub_first.eq_ignore_ascii_case("BISECT_START")
            || sub_first.eq_ignore_ascii_case("BISECT_LOG")
            || sub_first.eq_ignore_ascii_case("rebase-merge")
            || sub_first.eq_ignore_ascii_case("rebase-apply")
        {
            return ChangeFlags {
                refs_changed: false,
                status_changed: true,
                worktrees_changed: false,
            };
        }
        return ChangeFlags::default();
    }

    // `modules/<submod>/...` (submodule git dirs)
    if first.eq_ignore_ascii_case("modules") {
        if let Some(last) = parts.last() {
            if last.eq_ignore_ascii_case("HEAD")
                || last.eq_ignore_ascii_case("index")
                || last.eq_ignore_ascii_case("packed-refs")
                || parts.iter().any(|s| s.eq_ignore_ascii_case("refs"))
            {
                return ChangeFlags {
                    refs_changed: false,
                    status_changed: true,
                    worktrees_changed: false,
                };
            }
        }
        return ChangeFlags::default();
    }

    ChangeFlags::default()
}

fn classify_worktree_relative(rel: &str) -> ChangeFlags {
    if rel.is_empty() {
        // The repo root directory itself (Windows emits parent-dir MODIFIED events when
        // ignored children like `.git` or `target` change).
        return ChangeFlags::default();
    }

    let parts: Vec<&str> = rel.split('/').filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return ChangeFlags::default();
    }

    if parts[0].eq_ignore_ascii_case(".git") {
        let git_rel = if parts.len() > 1 {
            parts[1..].join("/")
        } else {
            String::new()
        };
        return classify_git_dir_relative(&git_rel);
    }

    // Ignore noisy build/dependency directories (both the directory itself and its contents)
    for seg in &parts {
        if *seg == "node_modules" || *seg == "target" {
            return ChangeFlags::default();
        }
    }

    ChangeFlags {
        refs_changed: false,
        status_changed: true,
        worktrees_changed: false,
    }
}

fn classify_watch_path(
    raw_path: &str,
    watch_root_norms: &[String],
    common_dir_norms: &[String],
) -> ChangeFlags {
    let norm = normalize_path_str(raw_path);

    // Check `common_dir` first because in standard repos `common_dir` is `<watch_root>/.git`
    if let Some(rel) = strip_any_prefix(&norm, common_dir_norms) {
        return classify_git_dir_relative(rel);
    }

    if let Some(rel) = strip_any_prefix(&norm, watch_root_norms) {
        return classify_worktree_relative(rel);
    }

    // Fallback if a path arrived through an unexpected symlink/mount alias
    if let Some(idx) = norm.find("/.git") {
        let after = &norm[idx + 5..];
        if after.is_empty() {
            return ChangeFlags::default();
        }
        if let Some(rest) = after.strip_prefix('/') {
            return classify_git_dir_relative(rest);
        }
    }

    if norm.split('/').any(|seg| seg == "node_modules" || seg == "target") {
        return ChangeFlags::default();
    }

    ChangeFlags {
        refs_changed: false,
        status_changed: true,
        worktrees_changed: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn win_roots() -> (Vec<String>, Vec<String>) {
        (
            vec![normalize_path_str(r"C:\Users\Dev\repo")],
            vec![normalize_path_str(r"C:\Users\Dev\repo\.git")],
        )
    }

    #[test]
    fn ignores_windows_git_dir_and_fsmonitor_noise() {
        let (root, common) = win_roots();
        let ignored = [
            r"C:\Users\Dev\repo",
            r"C:\Users\Dev\repo\.git",
            r"C:\Users\Dev\repo\.git\index.lock",
            r"C:\Users\Dev\repo\.git\HEAD.lock",
            r"C:\Users\Dev\repo\.git\fsmonitor--daemon",
            r"C:\Users\Dev\repo\.git\fsmonitor--daemon\cookies",
            r"C:\Users\Dev\repo\.git\fsmonitor--daemon\cookies\1234-5",
            r"C:\Users\Dev\repo\.git\objects",
            r"C:\Users\Dev\repo\.git\objects\ab\cdef0123",
            r"C:\Users\Dev\repo\.git\logs\HEAD",
            r"C:\Users\Dev\repo\.git\FETCH_HEAD",
            r"C:\Users\Dev\repo\.git\COMMIT_EDITMSG",
            r"C:\Users\Dev\repo\node_modules",
            r"C:\Users\Dev\repo\node_modules\pkg\index.js",
            r"C:\Users\Dev\repo\src-tauri\target",
            r"C:\Users\Dev\repo\src-tauri\target\debug\gitman.exe",
            r"\\?\C:\Users\Dev\repo\.git\fsmonitor--daemon\cookies\99-1",
        ];

        for p in ignored {
            let flags = classify_watch_path(p, &root, &common);
            assert!(
                !flags.any(),
                "expected path to be ignored, got {flags:?} for {p}"
            );
        }
    }

    #[test]
    fn detects_real_worktree_and_git_state_changes() {
        let (root, common) = win_roots();

        let src = classify_watch_path(r"C:\Users\Dev\repo\src\App.tsx", &root, &common);
        assert!(src.status_changed && !src.refs_changed && !src.worktrees_changed);

        // Cargo.lock in working tree is a real tracked file and should trigger status update
        let cargo_lock = classify_watch_path(r"C:\Users\Dev\repo\Cargo.lock", &root, &common);
        assert!(cargo_lock.status_changed && !cargo_lock.refs_changed);

        let index = classify_watch_path(r"C:\Users\Dev\repo\.git\index", &root, &common);
        assert!(index.status_changed && !index.refs_changed);

        let head = classify_watch_path(r"C:\Users\Dev\repo\.git\HEAD", &root, &common);
        assert!(head.refs_changed && head.status_changed && !head.worktrees_changed);

        let branch =
            classify_watch_path(r"C:\Users\Dev\repo\.git\refs\heads\main", &root, &common);
        assert!(branch.refs_changed && branch.status_changed);

        let packed = classify_watch_path(r"C:\Users\Dev\repo\.git\packed-refs", &root, &common);
        assert!(packed.refs_changed && packed.status_changed);

        let merge_head =
            classify_watch_path(r"C:\Users\Dev\repo\.git\MERGE_HEAD", &root, &common);
        assert!(merge_head.status_changed && !merge_head.refs_changed);
    }

    #[test]
    fn filters_linked_worktree_internal_noise() {
        let root = vec![normalize_path_str(r"C:\Users\Dev\repo-wt")];
        let common = vec![normalize_path_str(r"C:\Users\Dev\repo\.git")];

        assert!(!classify_watch_path(
            r"C:\Users\Dev\repo\.git\worktrees\repo-wt",
            &root,
            &common
        )
        .any());
        assert!(!classify_watch_path(
            r"C:\Users\Dev\repo\.git\worktrees\repo-wt\index.lock",
            &root,
            &common
        )
        .any());
        assert!(!classify_watch_path(
            r"C:\Users\Dev\repo\.git\worktrees\repo-wt\fsmonitor--daemon\cookies\42-1",
            &root,
            &common
        )
        .any());

        let wt_head = classify_watch_path(
            r"C:\Users\Dev\repo\.git\worktrees\repo-wt\HEAD",
            &root,
            &common,
        );
        assert!(wt_head.worktrees_changed && wt_head.refs_changed && wt_head.status_changed);

        let wt_index = classify_watch_path(
            r"C:\Users\Dev\repo\.git\worktrees\repo-wt\index",
            &root,
            &common,
        );
        assert!(wt_index.status_changed && !wt_index.worktrees_changed);
    }
}

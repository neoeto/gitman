use notify::RecursiveMode;
use notify_debouncer_mini::new_debouncer;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub struct RepoWatcher {
    _debouncer: notify_debouncer_mini::Debouncer<notify::RecommendedWatcher>,
    pub path: PathBuf,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoChangedEvent {
    pub path: String,
    pub refs_changed: bool,
    pub status_changed: bool,
    pub worktrees_changed: bool,
}

impl RepoWatcher {
    pub fn start(app: AppHandle, repo_path: PathBuf, common_dir: PathBuf) -> Option<Self> {
        let emitted_path = repo_path.to_string_lossy().to_string();
        let watch_root = repo_path.clone();

        let mut debouncer = new_debouncer(
            Duration::from_millis(320),
            move |res: Result<Vec<notify_debouncer_mini::DebouncedEvent>, notify::Error>| {
                let Ok(events) = res else { return };
                let mut refs_changed = false;
                let mut status_changed = false;
                let mut worktrees_changed = false;

                for ev in events {
                    let s = ev.path.to_string_lossy();
                    if should_ignore(&s) {
                        continue;
                    }
                    if s.contains("/.git/refs")
                        || s.contains("\\.git\\refs")
                        || s.ends_with("/HEAD")
                        || s.ends_with("\\HEAD")
                        || s.ends_with("packed-refs")
                    {
                        refs_changed = true;
                        status_changed = true;
                    } else if s.contains("/worktrees") || s.contains("\\worktrees") {
                        worktrees_changed = true;
                        refs_changed = true;
                        status_changed = true;
                    } else {
                        status_changed = true;
                    }
                }

                if refs_changed || status_changed || worktrees_changed {
                    let _ = app.emit(
                        "repo-changed",
                        RepoChangedEvent {
                            path: emitted_path.clone(),
                            refs_changed,
                            status_changed,
                            worktrees_changed,
                        },
                    );
                }
            },
        )
        .ok()?;

        let _ = debouncer
            .watcher()
            .watch(Path::new(&watch_root), RecursiveMode::Recursive);
        if common_dir != watch_root.join(".git") && common_dir.exists() {
            let _ = debouncer
                .watcher()
                .watch(&common_dir, RecursiveMode::Recursive);
        }

        Some(Self {
            _debouncer: debouncer,
            path: repo_path,
        })
    }
}

fn should_ignore(path_str: &str) -> bool {
    path_str.contains("/.git/objects/")
        || path_str.contains("\\.git\\objects\\")
        || path_str.ends_with(".lock")
        || path_str.contains("/node_modules/")
        || path_str.contains("\\node_modules\\")
        || path_str.contains("/target/")
        || path_str.contains("\\target\\")
}

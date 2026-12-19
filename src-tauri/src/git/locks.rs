use dashmap::DashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::Mutex;

/// Two-tier async lock registry matching Git's Worktree storage model:
/// - `common_dir` lock guards shared ref/repo ops (fetch, remote, gc, prune, worktree add/remove/move/repair)
/// - `worktree` lock guards index/working-tree ops (stage, commit, checkout, merge, rebase, conflict resolve)
#[derive(Default)]
pub struct LockRegistry {
    common_dir_locks: DashMap<PathBuf, Arc<Mutex<()>>>,
    worktree_locks: DashMap<PathBuf, Arc<Mutex<()>>>,
}

impl LockRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn common_lock(&self, common_dir: &Path) -> Arc<Mutex<()>> {
        let key = normalize_key(common_dir);
        self.common_dir_locks
            .entry(key)
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    pub fn worktree_lock(&self, worktree_path: &Path) -> Arc<Mutex<()>> {
        let key = normalize_key(worktree_path);
        self.worktree_locks
            .entry(key)
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }
}

fn normalize_key(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

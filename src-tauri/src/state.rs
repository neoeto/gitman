use crate::config::store::{ConfigStore, WorkspaceConfig};
use crate::error::AppResult;
use crate::git::env::{discover_git, GitEnvInfo};
use crate::git::locks::LockRegistry;
use crate::git::runner::GitRunner;
use crate::git::watch::RepoWatcher;
use dashmap::DashMap;
use lru::LruCache;
use std::num::NonZeroUsize;
use std::sync::{Arc, Mutex, RwLock};
use tokio_util::sync::CancellationToken;

pub struct AppState {
    pub store: ConfigStore,
    pub config: RwLock<WorkspaceConfig>,
    pub git_env: RwLock<Option<GitEnvInfo>>,
    pub locks: Arc<LockRegistry>,
    pub diff_cache: Mutex<LruCache<String, String>>,
    pub watcher: Mutex<Option<RepoWatcher>>,
    pub active_jobs: DashMap<String, CancellationToken>,
}

impl AppState {
    pub fn init() -> AppResult<Self> {
        let store = ConfigStore::new()?;
        let config = store.load();
        let git_env = discover_git(config.preferences.custom_git_path.as_deref()).ok();

        Ok(Self {
            store,
            config: RwLock::new(config),
            git_env: RwLock::new(git_env),
            locks: Arc::new(LockRegistry::new()),
            diff_cache: Mutex::new(LruCache::new(NonZeroUsize::new(64).unwrap())),
            watcher: Mutex::new(None),
            active_jobs: DashMap::new(),
        })
    }

    pub fn runner(&self) -> AppResult<GitRunner> {
        if let Some(ref info) = *self.git_env.read().unwrap() {
            return Ok(GitRunner::new(info));
        }
        let custom = self.config.read().unwrap().preferences.custom_git_path.clone();
        let info = discover_git(custom.as_deref())?;
        let runner = GitRunner::new(&info);
        *self.git_env.write().unwrap() = Some(info);
        Ok(runner)
    }

    pub fn refresh_git_env(&self, custom_path: Option<String>) -> AppResult<GitEnvInfo> {
        let info = discover_git(custom_path.as_deref())?;
        *self.git_env.write().unwrap() = Some(info.clone());
        Ok(info)
    }

    pub fn save_config(&self) -> AppResult<()> {
        let snapshot = self.config.read().unwrap().clone();
        self.store.save(&snapshot)
    }
}

use crate::config::store::{ConfigStore, WorkspaceConfig};
use crate::error::AppResult;
use crate::git::env::{
    discover_git, discover_git_with_path, merge_path_lists, probe_login_shell_path,
    resolve_base_path, GitEnvInfo,
};
use crate::git::locks::LockRegistry;
use crate::git::runner::{GitCommandLog, GitRunner};
use crate::git::watch::RepoWatcher;
use crate::terminal::TerminalManager;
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
    pub cmd_log: Arc<GitCommandLog>,
    pub terminal: TerminalManager,
}

impl AppState {
    pub fn init() -> AppResult<Self> {
        let store = ConfigStore::new()?;
        let config = store.load();

        Ok(Self {
            store,
            config: RwLock::new(config),
            git_env: RwLock::new(None),
            locks: Arc::new(LockRegistry::new()),
            diff_cache: Mutex::new(LruCache::new(NonZeroUsize::new(64).unwrap())),
            watcher: Mutex::new(None),
            active_jobs: DashMap::new(),
            cmd_log: Arc::new(GitCommandLog::new()),
            terminal: TerminalManager::new(),
        })
    }

    pub fn ensure_git_env(&self) -> Option<GitEnvInfo> {
        if let Some(ref info) = *self.git_env.read().unwrap() {
            return Some(info.clone());
        }
        let custom = self.config.read().unwrap().preferences.custom_git_path.clone();
        if let Ok(info) = discover_git(custom.as_deref()) {
            *self.git_env.write().unwrap() = Some(info.clone());
            return Some(info);
        }
        None
    }

    pub fn enrich_git_env_async(&self) {
        let custom = self.config.read().unwrap().preferences.custom_git_path.clone();
        let base_info = self.ensure_git_env();
        if let Some(shell_path) = probe_login_shell_path() {
            let current_path = base_info
                .as_ref()
                .map(|i| i.path_env.clone())
                .unwrap_or_else(resolve_base_path);
            let merged = merge_path_lists(&current_path, &shell_path);
            let mut guard = self.git_env.write().unwrap();
            if let Some(ref mut existing) = *guard {
                existing.path_env = merged;
            } else if let Ok(info) = discover_git_with_path(custom.as_deref(), merged) {
                *guard = Some(info);
            }
        }
    }

    pub fn runner(&self) -> AppResult<GitRunner> {
        if let Some(ref info) = *self.git_env.read().unwrap() {
            return Ok(GitRunner::with_log(info, self.cmd_log.clone()));
        }
        let custom = self.config.read().unwrap().preferences.custom_git_path.clone();
        let info = discover_git(custom.as_deref())?;
        let runner = GitRunner::with_log(&info, self.cmd_log.clone());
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

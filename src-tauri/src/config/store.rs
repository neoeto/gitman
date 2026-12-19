use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoGroup {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub collapsed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    pub common_dir: String,
    #[serde(default)]
    pub group_id: Option<String>,
    #[serde(default)]
    pub favorite: bool,
    pub last_opened_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabEntry {
    pub id: String,
    pub path: String,
    pub label: String,
    #[serde(default)]
    pub is_worktree: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum GlassMode {
    Liquid,
    Frosted,
    Solid,
}

impl Default for GlassMode {
    fn default() -> Self {
        Self::Liquid
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    System,
    Light,
    Dark,
}

impl Default for ThemeMode {
    fn default() -> Self {
        Self::System
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    #[serde(default)]
    pub theme: ThemeMode,
    #[serde(default)]
    pub glass_mode: GlassMode,
    #[serde(default = "default_lang")]
    pub lang: String,
    #[serde(default = "default_diff_mode")]
    pub diff_mode: String,
    #[serde(default = "default_font_size")]
    pub font_size: u16,
    #[serde(default)]
    pub ignore_whitespace: bool,
    #[serde(default = "default_git_fetch_prune")]
    pub fetch_prune: bool,
    #[serde(default)]
    pub custom_git_path: Option<String>,
}

fn default_lang() -> String {
    "zh-CN".into()
}
fn default_diff_mode() -> String {
    "unified".into()
}
fn default_font_size() -> u16 {
    12
}
fn default_git_fetch_prune() -> bool {
    true
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            theme: ThemeMode::System,
            glass_mode: GlassMode::Liquid,
            lang: default_lang(),
            diff_mode: default_diff_mode(),
            font_size: default_font_size(),
            ignore_whitespace: false,
            fetch_prune: true,
            custom_git_path: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceConfig {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub groups: Vec<RepoGroup>,
    #[serde(default)]
    pub repos: Vec<RepoEntry>,
    #[serde(default)]
    pub tabs: Vec<TabEntry>,
    #[serde(default)]
    pub active_tab_id: Option<String>,
    #[serde(default)]
    pub preferences: Preferences,
}

fn default_version() -> u32 {
    1
}

impl Default for WorkspaceConfig {
    fn default() -> Self {
        Self {
            version: 1,
            groups: Vec::new(),
            repos: Vec::new(),
            tabs: Vec::new(),
            active_tab_id: None,
            preferences: Preferences::default(),
        }
    }
}

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub struct ConfigStore {
    path: PathBuf,
}

impl ConfigStore {
    pub fn new() -> AppResult<Self> {
        let base = dirs::config_dir()
            .ok_or_else(|| AppError::Repo("Cannot resolve OS config directory".into()))?;
        let dir = base.join("com.marchingtech.desktop");
        fs::create_dir_all(&dir)?;
        Ok(Self {
            path: dir.join("workspace.json"),
        })
    }

    pub fn load(&self) -> WorkspaceConfig {
        match fs::read_to_string(&self.path) {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => WorkspaceConfig::default(),
        }
    }

    pub fn save(&self, cfg: &WorkspaceConfig) -> AppResult<()> {
        let tmp = self.path.with_extension("json.tmp");
        let serialized = serde_json::to_string_pretty(cfg)?;
        fs::write(&tmp, serialized)?;
        fs::rename(&tmp, &self.path)?;
        Ok(())
    }
}

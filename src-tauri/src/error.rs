use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Git executable not found: {0}")]
    GitNotFound(String),

    #[error("Git command failed ({code}): {stderr}")]
    GitCommand { code: i32, stderr: String },

    #[error("Git operation cancelled")]
    Cancelled,

    #[error("Repository error: {0}")]
    Repo(String),

    #[error("Worktree conflict: branch '{branch}' is already checked out at '{worktree_path}'")]
    BranchInUse {
        branch: String,
        worktree_path: String,
    },

    #[error("Conflict error: {0}")]
    Conflict(String),

    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Invalid input: {0}")]
    InvalidInput(String),
}

#[derive(Debug, Serialize)]
pub struct SerializedError {
    pub kind: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_kind: Option<&'static str>,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let payload = match self {
            AppError::GitNotFound(_) => SerializedError {
                kind: "git_not_found",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
                auth_kind: None,
            },
            AppError::GitCommand { stderr, .. } => SerializedError {
                kind: "git_command",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
                auth_kind: crate::git::auth::classify_git_auth_error(stderr),
            },
            AppError::Cancelled => SerializedError {
                kind: "cancelled",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
                auth_kind: None,
            },
            AppError::BranchInUse {
                branch,
                worktree_path,
            } => SerializedError {
                kind: "branch_in_use",
                message: self.to_string(),
                branch: Some(branch.clone()),
                worktree_path: Some(worktree_path.clone()),
                auth_kind: None,
            },
            AppError::Repo(_) => SerializedError {
                kind: "repo",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
                auth_kind: None,
            },
            AppError::Conflict(_) => SerializedError {
                kind: "conflict",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
                auth_kind: None,
            },
            AppError::InvalidInput(_) => SerializedError {
                kind: "invalid_input",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
                auth_kind: None,
            },
            _ => SerializedError {
                kind: "internal",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
                auth_kind: None,
            },
        };
        payload.serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;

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
            },
            AppError::GitCommand { .. } => SerializedError {
                kind: "git_command",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
            },
            AppError::Cancelled => SerializedError {
                kind: "cancelled",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
            },
            AppError::BranchInUse {
                branch,
                worktree_path,
            } => SerializedError {
                kind: "branch_in_use",
                message: self.to_string(),
                branch: Some(branch.clone()),
                worktree_path: Some(worktree_path.clone()),
            },
            AppError::Repo(_) => SerializedError {
                kind: "repo",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
            },
            AppError::Conflict(_) => SerializedError {
                kind: "conflict",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
            },
            AppError::InvalidInput(_) => SerializedError {
                kind: "invalid_input",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
            },
            _ => SerializedError {
                kind: "internal",
                message: self.to_string(),
                branch: None,
                worktree_path: None,
            },
        };
        payload.serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;

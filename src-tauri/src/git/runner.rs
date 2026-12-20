use crate::error::{AppError, AppResult};
use crate::git::env::{apply_no_window, sanitize_child_env_tokio, GitEnvInfo};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

const MAX_LOG_ENTRIES: usize = 200;
const MAX_OUTPUT_CHARS: usize = 2500;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLogEntry {
    pub id: u64,
    pub timestamp: i64,
    pub cwd: Option<String>,
    pub command: String,
    pub exit_code: i32,
    pub duration_ms: u64,
    pub stdout: String,
    pub stderr: String,
    pub is_write: bool,
}

pub struct GitCommandLog {
    next_id: AtomicU64,
    entries: Mutex<VecDeque<GitLogEntry>>,
    app_handle: Mutex<Option<AppHandle>>,
}

impl Default for GitCommandLog {
    fn default() -> Self {
        Self::new()
    }
}

impl GitCommandLog {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            entries: Mutex::new(VecDeque::with_capacity(MAX_LOG_ENTRIES)),
            app_handle: Mutex::new(None),
        }
    }

    pub fn attach_app_handle(&self, handle: AppHandle) {
        *self.app_handle.lock().unwrap() = Some(handle);
    }

    pub fn record(
        &self,
        cwd: Option<&Path>,
        args: &[String],
        exit_code: i32,
        duration_ms: u64,
        raw_stdout: &[u8],
        raw_stderr: &str,
    ) {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let command = format_git_command(args);
        let is_write = is_write_git_command(args);
        let stdout = sanitize_output_preview(&String::from_utf8_lossy(raw_stdout));
        let stderr = sanitize_output_preview(raw_stderr);

        let entry = GitLogEntry {
            id,
            timestamp,
            cwd: cwd.map(|p| p.to_string_lossy().to_string()),
            command,
            exit_code,
            duration_ms,
            stdout,
            stderr,
            is_write,
        };

        {
            let mut guard = self.entries.lock().unwrap();
            if guard.len() >= MAX_LOG_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry.clone());
        }

        if let Some(ref handle) = *self.app_handle.lock().unwrap() {
            let _ = handle.emit("git-command-log", &entry);
        }
    }

    pub fn list(&self) -> Vec<GitLogEntry> {
        self.entries.lock().unwrap().iter().cloned().collect()
    }

    pub fn clear(&self) {
        self.entries.lock().unwrap().clear();
    }
}

pub fn format_git_command(args: &[String]) -> String {
    let mut parts = Vec::with_capacity(args.len() + 1);
    parts.push("git".to_string());
    for a in args {
        if a.is_empty() || a.chars().any(|c| c.is_whitespace() || c == '"' || c == '\'') {
            parts.push(format!("\"{}\"", a.replace('"', "\\\"")));
        } else {
            parts.push(a.clone());
        }
    }
    parts.join(" ")
}

pub fn is_write_git_command(args: &[String]) -> bool {
    let Some(sub) = args.first().map(String::as_str) else {
        return false;
    };
    match sub {
        "add" | "commit" | "commit-tree" | "reset" | "restore" | "clean" | "apply" | "am"
        | "checkout" | "switch" | "merge" | "rebase" | "cherry-pick" | "revert" | "fetch"
        | "pull" | "push" | "clone" | "init" | "rm" | "mv" | "update-ref" => true,
        "branch" => !args.iter().any(|a| a == "--contains" || a == "-a" || a == "-r" || a == "--list"),
        "tag" => args.iter().any(|a| a == "-d" || a == "-a" || a == "-m") || args.len() >= 2,
        "remote" => !matches!(args.get(1).map(String::as_str), None | Some("-v")),
        "stash" => !matches!(args.get(1).map(String::as_str), Some("list") | Some("show")),
        "worktree" => !matches!(args.get(1).map(String::as_str), Some("list")),
        "submodule" => !matches!(args.get(1).map(String::as_str), Some("status") | None),
        "bisect" => !matches!(args.get(1).map(String::as_str), Some("log") | Some("view")),
        "config" => args.len() >= 3 && !args.iter().any(|a| a == "--get" || a == "--list" || a == "--bool"),
        _ => false,
    }
}

fn sanitize_output_preview(raw: &str) -> String {
    let cleaned = raw.replace('\0', " ").replace('\x1f', " | ").replace('\x1e', "\n");
    let trimmed = cleaned.trim();
    if trimmed.chars().count() <= MAX_OUTPUT_CHARS {
        trimmed.to_string()
    } else {
        let mut s: String = trimmed.chars().take(MAX_OUTPUT_CHARS).collect();
        s.push_str("\n... (truncated)");
        s
    }
}

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub code: i32,
    pub stdout: Vec<u8>,
    pub stderr: String,
}

impl GitOutput {
    pub fn stdout_str(&self) -> String {
        String::from_utf8_lossy(&self.stdout).to_string()
    }
}

#[derive(Default)]
pub struct RunOptions<'a> {
    pub cwd: Option<&'a Path>,
    pub args: Vec<String>,
    pub stdin_bytes: Option<Vec<u8>>,
    pub env: HashMap<String, String>,
    pub allow_nonzero: bool,
    pub non_interactive: bool,
    pub cancel: Option<CancellationToken>,
}

#[derive(Clone)]
pub struct GitRunner {
    git_path: String,
    path_env: String,
    cmd_log: Option<Arc<GitCommandLog>>,
}

impl GitRunner {
    pub fn new(info: &GitEnvInfo) -> Self {
        Self {
            git_path: info.git_path.clone(),
            path_env: info.path_env.clone(),
            cmd_log: None,
        }
    }

    pub fn with_log(info: &GitEnvInfo, cmd_log: Arc<GitCommandLog>) -> Self {
        Self {
            git_path: info.git_path.clone(),
            path_env: info.path_env.clone(),
            cmd_log: Some(cmd_log),
        }
    }

    /// Returns a cloned runner that executes git commands without recording to the command console log.
    pub fn without_log(&self) -> Self {
        Self {
            git_path: self.git_path.clone(),
            path_env: self.path_env.clone(),
            cmd_log: None,
        }
    }

    pub fn git_path(&self) -> &str {
        &self.git_path
    }

    fn build_cmd(&self, opts: &RunOptions<'_>) -> Command {
        let mut cmd = Command::new(&self.git_path);
        cmd.arg("-c")
            .arg("core.quotepath=false")
            .arg("-c")
            .arg("color.ui=false")
            .arg("-c")
            .arg("core.pager=cat");

        for arg in &opts.args {
            cmd.arg(arg);
        }

        if let Some(cwd) = opts.cwd {
            cmd.current_dir(cwd);
        }

        cmd.env("PATH", &self.path_env);
        cmd.env("LC_ALL", "C");
        cmd.env("LANG", "C");
        cmd.env("LANGUAGE", "C");
        if opts.non_interactive {
            cmd.env("GIT_TERMINAL_PROMPT", "0");
        }
        // Prevent read-only git commands (status, diff, ls-files, etc.) from taking
        // optional index locks and rewriting `.git/index`, which triggers recursive
        // file-watcher refresh loops (especially on Windows).
        if !is_write_git_command(&opts.args) {
            cmd.env("GIT_OPTIONAL_LOCKS", "0");
        }
        for (k, v) in &opts.env {
            cmd.env(k, v);
        }

        cmd.stdin(if opts.stdin_bytes.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        });
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        cmd.kill_on_drop(true);
        apply_no_window(&mut cmd);
        sanitize_child_env_tokio(&mut cmd);
        cmd
    }

    pub async fn run(&self, opts: RunOptions<'_>) -> AppResult<GitOutput> {
        let started = Instant::now();
        let mut child = self
            .build_cmd(&opts)
            .spawn()
            .map_err(|e| AppError::GitNotFound(format!("Failed to execute git: {e}")))?;

        if let Some(bytes) = opts.stdin_bytes {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(&bytes).await;
                let _ = stdin.shutdown().await;
            }
        }

        let wait_fut = child.wait_with_output();
        let output = if let Some(token) = opts.cancel {
            tokio::select! {
                res = wait_fut => res?,
                _ = token.cancelled() => {
                    if let Some(ref log) = self.cmd_log {
                        log.record(
                            opts.cwd,
                            &opts.args,
                            -1,
                            started.elapsed().as_millis() as u64,
                            b"",
                            "Cancelled",
                        );
                    }
                    return Err(AppError::Cancelled);
                }
            }
        } else {
            wait_fut.await?
        };

        let duration_ms = started.elapsed().as_millis() as u64;
        let code = output.status.code().unwrap_or(-1);
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

        if let Some(ref log) = self.cmd_log {
            log.record(opts.cwd, &opts.args, code, duration_ms, &output.stdout, &stderr);
        }

        if !output.status.success() && !opts.allow_nonzero {
            return Err(AppError::GitCommand {
                code,
                stderr: if stderr.is_empty() {
                    String::from_utf8_lossy(&output.stdout).trim().to_string()
                } else {
                    stderr
                },
            });
        }

        Ok(GitOutput {
            code,
            stdout: output.stdout,
            stderr,
        })
    }

    pub async fn run_args(&self, cwd: &Path, args: Vec<String>) -> AppResult<GitOutput> {
        self.run(RunOptions {
            cwd: Some(cwd),
            args,
            non_interactive: true,
            ..Default::default()
        })
        .await
    }

    pub async fn run_streaming<F>(
        &self,
        opts: RunOptions<'_>,
        mut on_line: F,
    ) -> AppResult<i32>
    where
        F: FnMut(String) + Send,
    {
        let started = Instant::now();
        let mut child = self
            .build_cmd(&opts)
            .spawn()
            .map_err(|e| AppError::GitNotFound(format!("Failed to execute git: {e}")))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(256);

        let tx1 = tx.clone();
        let h_out = tokio::spawn(async move {
            if let Some(s) = stdout {
                let mut lines = BufReader::new(s).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if tx1.send(line).await.is_err() {
                        break;
                    }
                }
            }
        });
        let h_err = tokio::spawn(async move {
            if let Some(s) = stderr {
                let mut lines = BufReader::new(s).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if tx.send(line).await.is_err() {
                        break;
                    }
                }
            }
        });

        let mut stderr_tail: Vec<String> = Vec::new();
        let cancel = opts.cancel.clone();

        loop {
            if let Some(ref token) = cancel {
                tokio::select! {
                    maybe_line = rx.recv() => {
                        match maybe_line {
                            Some(line) => {
                                if stderr_tail.len() > 40 {
                                    stderr_tail.remove(0);
                                }
                                stderr_tail.push(line.clone());
                                on_line(line);
                            }
                            None => break,
                        }
                    }
                    _ = token.cancelled() => {
                        let _ = child.kill().await;
                        if let Some(ref log) = self.cmd_log {
                            log.record(
                                opts.cwd,
                                &opts.args,
                                -1,
                                started.elapsed().as_millis() as u64,
                                b"",
                                "Cancelled",
                            );
                        }
                        return Err(AppError::Cancelled);
                    }
                }
            } else {
                match rx.recv().await {
                    Some(line) => {
                        if stderr_tail.len() > 40 {
                            stderr_tail.remove(0);
                        }
                        stderr_tail.push(line.clone());
                        on_line(line);
                    }
                    None => break,
                }
            }
        }

        let _ = h_out.await;
        let _ = h_err.await;
        let status = child.wait().await?;
        let code = status.code().unwrap_or(-1);
        let duration_ms = started.elapsed().as_millis() as u64;
        let joined_tail = stderr_tail.join("\n");

        if let Some(ref log) = self.cmd_log {
            log.record(
                opts.cwd,
                &opts.args,
                code,
                duration_ms,
                if code == 0 { joined_tail.as_bytes() } else { b"" },
                if code != 0 { &joined_tail } else { "" },
            );
        }

        if !status.success() && !opts.allow_nonzero {
            return Err(AppError::GitCommand {
                code,
                stderr: joined_tail,
            });
        }
        Ok(code)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_and_classifies_git_commands() {
        let add_args = vec!["add".into(), "src/my file.ts".into()];
        assert_eq!(format_git_command(&add_args), "git add \"src/my file.ts\"");
        assert!(is_write_git_command(&add_args));

        let status_args = vec!["status".into(), "--porcelain=v2".into()];
        assert!(!is_write_git_command(&status_args));

        let stash_list = vec!["stash".into(), "list".into()];
        assert!(!is_write_git_command(&stash_list));

        let stash_push = vec!["stash".into(), "push".into()];
        assert!(is_write_git_command(&stash_push));
    }

    #[test]
    fn ring_buffer_caps_and_clears_entries() {
        let log = GitCommandLog::new();
        for i in 0..210 {
            log.record(None, &["status".into()], 0, i, b"ok", "");
        }
        let entries = log.list();
        assert_eq!(entries.len(), MAX_LOG_ENTRIES);
        assert_eq!(entries.first().unwrap().id, 11);
        assert_eq!(entries.last().unwrap().id, 210);
        log.clear();
        assert!(log.list().is_empty());
    }
}

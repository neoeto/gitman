use crate::error::{AppError, AppResult};
use crate::git::env::{apply_no_window, sanitize_child_env_tokio, GitEnvInfo};
use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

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
}

impl GitRunner {
    pub fn new(info: &GitEnvInfo) -> Self {
        Self {
            git_path: info.git_path.clone(),
            path_env: info.path_env.clone(),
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
        if opts.non_interactive {
            cmd.env("GIT_TERMINAL_PROMPT", "0");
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
                    return Err(AppError::Cancelled);
                }
            }
        } else {
            wait_fut.await?
        };

        let code = output.status.code().unwrap_or(-1);
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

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

        if !status.success() && !opts.allow_nonzero {
            return Err(AppError::GitCommand {
                code,
                stderr: stderr_tail.join("\n"),
            });
        }
        Ok(code)
    }
}

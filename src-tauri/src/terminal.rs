use crate::error::{AppError, AppResult};
use crate::git::env::merge_path_lists;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSessionInfo {
    pub id: String,
    pub cwd: String,
    pub shell: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExitEvent {
    pub session_id: String,
    pub exit_code: Option<u32>,
}

struct TerminalSession {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
}

impl TerminalSession {
    fn kill(&self) {
        if let Ok(mut k) = self.killer.lock() {
            let _ = k.kill();
        }
    }
}

pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, Arc<TerminalSession>>>>,
}

impl Default for TerminalManager {
    fn default() -> Self {
        Self::new()
    }
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn create(
        &self,
        app: AppHandle,
        session_id: String,
        cwd: Option<String>,
        cols: u16,
        rows: u16,
        extra_path: Option<String>,
        on_output: Channel<InvokeResponseBody>,
    ) -> AppResult<TerminalSessionInfo> {
        let trimmed_id = session_id.trim();
        if trimmed_id.is_empty() {
            return Err(AppError::InvalidInput("Terminal session id cannot be empty".into()));
        }

        // Replace any existing session using the same id
        self.close(trimmed_id)?;

        let resolved_cwd = resolve_initial_cwd(cwd.as_deref());
        let (shell_path, shell_args) = detect_default_shell();
        let shell_label = Path::new(&shell_path)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| shell_path.clone());

        let safe_cols = cols.max(2);
        let safe_rows = rows.max(2);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: safe_rows,
                cols: safe_cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::Repo(format!("Failed to open PTY: {e}")))?;

        let mut cmd = CommandBuilder::new(&shell_path);
        for arg in shell_args {
            cmd.arg(arg);
        }
        cmd.cwd(&resolved_cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "GitMan");

        if let Some(extra) = extra_path.as_deref().filter(|s| !s.is_empty()) {
            let cur = std::env::var("PATH").unwrap_or_default();
            cmd.env("PATH", merge_path_lists(&cur, extra));
        }

        #[cfg(not(target_os = "windows"))]
        {
            let lang_ok = std::env::var("LANG")
                .map(|v| {
                    let lower = v.to_ascii_lowercase();
                    !v.trim().is_empty() && lower != "c" && lower != "posix"
                })
                .unwrap_or(false);
            if !lang_ok {
                cmd.env("LANG", "en_US.UTF-8");
            }
        }

        #[cfg(target_os = "macos")]
        {
            cmd.env_remove("__CFBundleIdentifier");
            cmd.env_remove("XPC_SERVICE_NAME");
        }

        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| AppError::Repo(format!("Failed to spawn shell '{shell_path}': {e}")))?;

        // Drop slave end in parent so EOF is delivered when the shell exits
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| AppError::Repo(format!("Failed to clone PTY reader: {e}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| AppError::Repo(format!("Failed to open PTY writer: {e}")))?;
        let killer = child.clone_killer();

        let session = Arc::new(TerminalSession {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            killer: Mutex::new(killer),
        });

        let id_owned = trimmed_id.to_string();
        self.sessions
            .lock()
            .unwrap()
            .insert(id_owned.clone(), Arc::clone(&session));

        let sessions_ref = Arc::clone(&self.sessions);
        let session_ref = Arc::clone(&session);
        let id_for_thread = id_owned.clone();

        std::thread::Builder::new()
            .name(format!("pty-reader-{id_for_thread}"))
            .spawn(move || {
                let mut buf = [0u8; 8192];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            if on_output
                                .send(InvokeResponseBody::Raw(buf[..n].to_vec()))
                                .is_err()
                            {
                                break;
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }

                let exit_code = child.wait().ok().map(|status| status.exit_code());

                {
                    let mut map = sessions_ref.lock().unwrap();
                    if let Some(existing) = map.get(&id_for_thread) {
                        if Arc::ptr_eq(existing, &session_ref) {
                            map.remove(&id_for_thread);
                        }
                    }
                }

                let _ = app.emit(
                    "terminal-exit",
                    TerminalExitEvent {
                        session_id: id_for_thread,
                        exit_code,
                    },
                );
            })
            .map_err(|e| AppError::Repo(format!("Failed to spawn PTY reader thread: {e}")))?;

        Ok(TerminalSessionInfo {
            id: id_owned,
            cwd: resolved_cwd.to_string_lossy().to_string(),
            shell: shell_label,
        })
    }

    pub fn write(&self, session_id: &str, data: &str) -> AppResult<()> {
        let session = {
            let map = self.sessions.lock().unwrap();
            map.get(session_id).cloned()
        };
        let Some(session) = session else {
            return Err(AppError::InvalidInput(format!(
                "Terminal session not found: {session_id}"
            )));
        };
        let mut writer = session
            .writer
            .lock()
            .map_err(|_| AppError::Repo("Terminal writer lock poisoned".into()))?;
        writer.write_all(data.as_bytes())?;
        writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> AppResult<()> {
        let session = {
            let map = self.sessions.lock().unwrap();
            map.get(session_id).cloned()
        };
        let Some(session) = session else {
            return Ok(());
        };
        let master = session
            .master
            .lock()
            .map_err(|_| AppError::Repo("Terminal PTY lock poisoned".into()))?;
        master
            .resize(PtySize {
                rows: rows.max(2),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::Repo(format!("Failed to resize PTY: {e}")))?;
        Ok(())
    }

    pub fn close(&self, session_id: &str) -> AppResult<()> {
        let removed = self.sessions.lock().unwrap().remove(session_id);
        if let Some(session) = removed {
            session.kill();
        }
        Ok(())
    }

    pub fn kill_all(&self) {
        let all: Vec<Arc<TerminalSession>> = {
            let mut map = self.sessions.lock().unwrap();
            map.drain().map(|(_, s)| s).collect()
        };
        for session in all {
            session.kill();
        }
    }
}

impl Drop for TerminalManager {
    fn drop(&mut self) {
        self.kill_all();
    }
}

fn resolve_initial_cwd(cwd: Option<&str>) -> PathBuf {
    if let Some(raw) = cwd.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(raw);
        if p.is_dir() {
            return p;
        }
    }
    if let Some(home) = dirs::home_dir() {
        if home.is_dir() {
            return home;
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn detect_default_shell() -> (String, Vec<String>) {
    #[cfg(target_os = "windows")]
    {
        if let Ok(comspec) = std::env::var("COMSPEC") {
            let trimmed = comspec.trim();
            if !trimmed.is_empty() && Path::new(trimmed).exists() {
                return (trimmed.to_string(), Vec::new());
            }
        }
        return ("cmd.exe".to_string(), Vec::new());
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(env_shell) = std::env::var("SHELL") {
            let trimmed = env_shell.trim();
            if !trimmed.is_empty() && Path::new(trimmed).exists() {
                let args = if cfg!(target_os = "macos") {
                    vec!["-l".to_string()]
                } else {
                    Vec::new()
                };
                return (trimmed.to_string(), args);
            }
        }
        #[cfg(target_os = "macos")]
        let candidates = ["/bin/zsh", "/bin/bash", "/bin/sh"];
        #[cfg(not(target_os = "macos"))]
        let candidates = ["/bin/bash", "/bin/zsh", "/bin/sh"];

        for c in candidates {
            if Path::new(c).exists() {
                let args = if cfg!(target_os = "macos") && c != "/bin/sh" {
                    vec!["-l".to_string()]
                } else {
                    Vec::new()
                };
                return (c.to_string(), args);
            }
        }
        ("/bin/sh".to_string(), Vec::new())
    }
}

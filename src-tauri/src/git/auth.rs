use crate::error::{AppError, AppResult};
use crate::git::env::{apply_no_window, sanitize_child_env_tokio};
use crate::git::runner::GitRunner;
use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

static ASKPASS_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitAuthInput {
    pub username: Option<String>,
    pub password: Option<String>,
    pub save_credentials: Option<bool>,
    pub ssh_key_path: Option<String>,
    pub ssh_passphrase: Option<String>,
    pub accept_new_host_key: Option<bool>,
}

impl std::fmt::Debug for GitAuthInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GitAuthInput")
            .field("username", &self.username)
            .field("password", &self.password.as_ref().map(|_| "***"))
            .field("save_credentials", &self.save_credentials)
            .field("ssh_key_path", &self.ssh_key_path)
            .field("ssh_passphrase", &self.ssh_passphrase.as_ref().map(|_| "***"))
            .field("accept_new_host_key", &self.accept_new_host_key)
            .finish()
    }
}

impl GitAuthInput {
    pub fn has_https_creds(&self) -> bool {
        self.username
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
            || self
                .password
                .as_deref()
                .is_some_and(|s| !s.is_empty())
    }

    pub fn has_ssh_config(&self) -> bool {
        self.ssh_key_path
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
            || self
                .ssh_passphrase
                .as_deref()
                .is_some_and(|s| !s.is_empty())
            || self.accept_new_host_key.unwrap_or(false)
    }

    pub fn is_empty(&self) -> bool {
        !self.has_https_creds() && !self.has_ssh_config()
    }
}

/// RAII guard holding temporary `GIT_ASKPASS` / `SSH_ASKPASS` script & child environment.
/// Secrets are passed strictly via child process environment variables (never written to disk,
/// never embedded in URLs, and never recorded in Git command logs).
pub struct AuthEnvGuard {
    pub env: HashMap<String, String>,
    askpass_path: Option<PathBuf>,
    ssh_command_for_config: Option<String>,
}

impl AuthEnvGuard {
    pub fn prepare(auth: Option<&GitAuthInput>) -> AppResult<Self> {
        let mut env = HashMap::new();
        let Some(auth) = auth.filter(|a| !a.is_empty()) else {
            return Ok(Self {
                env,
                askpass_path: None,
                ssh_command_for_config: None,
            });
        };

        let mut askpass_path = None;
        let has_https = auth.has_https_creds();
        let has_passphrase = auth
            .ssh_passphrase
            .as_deref()
            .is_some_and(|s| !s.is_empty());

        if has_https || has_passphrase {
            let script_path = create_temp_askpass_script()?;
            let script_str = script_path.to_string_lossy().to_string();

            if has_https {
                let user = auth
                    .username
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("git");
                let pass = auth.password.as_deref().unwrap_or("");
                env.insert("GIT_ASKPASS".into(), script_str.clone());
                env.insert("GIT_TERMINAL_PROMPT".into(), "0".into());
                env.insert("GCM_INTERACTIVE".into(), "never".into());
                env.insert("GITMAN_AUTH_USER".into(), user.to_string());
                env.insert("GITMAN_AUTH_PASS".into(), pass.to_string());
            }

            if has_passphrase {
                let phrase = auth.ssh_passphrase.as_deref().unwrap_or("");
                env.insert("SSH_ASKPASS".into(), script_str);
                env.insert("SSH_ASKPASS_REQUIRE".into(), "force".into());
                env.insert("DISPLAY".into(), "gitman:0".into());
                env.insert("GITMAN_AUTH_PASSPHRASE".into(), phrase.to_string());
            }

            askpass_path = Some(script_path);
        }

        let key_path = auth
            .ssh_key_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let accept_new = auth.accept_new_host_key.unwrap_or(false);

        let ssh_command_for_config = key_path.map(|k| build_ssh_command(Some(k), false, false));

        if key_path.is_some() || accept_new {
            let ssh_cmd = build_ssh_command(key_path, accept_new, !has_passphrase);
            env.insert("GIT_SSH_COMMAND".into(), ssh_cmd);
        }

        Ok(Self {
            env,
            askpass_path,
            ssh_command_for_config,
        })
    }

    pub fn ssh_command_for_config(&self) -> Option<&str> {
        self.ssh_command_for_config.as_deref()
    }
}

impl Drop for AuthEnvGuard {
    fn drop(&mut self) {
        if let Some(ref p) = self.askpass_path {
            let _ = std::fs::remove_file(p);
        }
    }
}

fn shell_quote_single(s: &str) -> String {
    #[cfg(windows)]
    {
        format!("\"{}\"", s.replace('"', "\\\""))
    }
    #[cfg(not(windows))]
    {
        format!("'{}'", s.replace('\'', "'\\''"))
    }
}

pub fn build_ssh_command(
    key_path: Option<&str>,
    accept_new_host_key: bool,
    batch_mode: bool,
) -> String {
    let mut parts = vec!["ssh".to_string()];
    if let Some(k) = key_path.map(str::trim).filter(|s| !s.is_empty()) {
        parts.push("-i".into());
        parts.push(shell_quote_single(k));
        parts.push("-o".into());
        parts.push("IdentitiesOnly=yes".into());
    }
    if accept_new_host_key {
        parts.push("-o".into());
        parts.push("StrictHostKeyChecking=accept-new".into());
    }
    if batch_mode {
        parts.push("-o".into());
        parts.push("BatchMode=yes".into());
    }
    parts.join(" ")
}

fn create_temp_askpass_script() -> AppResult<PathBuf> {
    let seq = ASKPASS_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();

    #[cfg(windows)]
    let (ext, body) = (
        "cmd",
        "@echo off\r\n\
         echo %~1 | findstr /I \"username login\" >nul && (echo %GITMAN_AUTH_USER%& exit /b 0)\r\n\
         echo %~1 | findstr /I \"passphrase\" >nul && (echo %GITMAN_AUTH_PASSPHRASE%& exit /b 0)\r\n\
         echo %GITMAN_AUTH_PASS%\r\n",
    );

    #[cfg(not(windows))]
    let (ext, body) = (
        "sh",
        "#!/bin/sh\n\
         case \"$1\" in\n\
           *[Uu]sername*|*[Ll]ogin*) printf '%s\\n' \"$GITMAN_AUTH_USER\" ;;\n\
           *[Pp]assphrase*) printf '%s\\n' \"$GITMAN_AUTH_PASSPHRASE\" ;;\n\
           *) printf '%s\\n' \"$GITMAN_AUTH_PASS\" ;;\n\
         esac\n",
    );

    let path = std::env::temp_dir().join(format!("gitman-askpass-{pid}-{nanos}-{seq}.{ext}"));
    std::fs::write(&path, body)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))?;
    }

    Ok(path)
}

/// Parses `http(s)://[user@]host[:port]/...` into `(protocol, host)` for `git credential approve`.
pub fn parse_http_credential_target(url: &str) -> Option<(String, String)> {
    let trimmed = url.trim();
    let (protocol, rest) = if let Some(r) = trimmed.strip_prefix("https://") {
        ("https", r)
    } else if let Some(r) = trimmed.strip_prefix("http://") {
        ("http", r)
    } else {
        return None;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
    if host.is_empty() || host.contains('\n') || host.contains('\r') {
        return None;
    }
    Some((protocol.to_string(), host.to_string()))
}

/// Silently stores verified HTTPS credentials into Git's configured system credential helper
/// (e.g. macOS Keychain `osxkeychain` or Git Credential Manager) without logging secrets.
pub async fn approve_https_credentials(
    runner: &GitRunner,
    remote_url: &str,
    auth: &GitAuthInput,
) {
    if !auth.save_credentials.unwrap_or(false) || !auth.has_https_creds() {
        return;
    }
    let Some((protocol, host)) = parse_http_credential_target(remote_url) else {
        return;
    };
    let user = auth
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("git");
    let pass = auth.password.as_deref().unwrap_or("");
    if pass.is_empty() {
        return;
    }
    if user.contains('\n') || user.contains('\r') || pass.contains('\n') || pass.contains('\r') {
        return;
    }

    let payload = format!(
        "protocol={protocol}\nhost={host}\nusername={user}\npassword={pass}\n\n"
    );

    let mut cmd = Command::new(runner.git_path());
    cmd.args(["credential", "approve"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    apply_no_window(&mut cmd);
    sanitize_child_env_tokio(&mut cmd);

    if let Ok(mut child) = cmd.spawn() {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(payload.as_bytes()).await;
            let _ = stdin.shutdown().await;
        }
        let _ = child.wait().await;
    }
}

/// Resolves a repository's remote URL (defaults to `origin` if `remote` is `None`).
pub async fn resolve_remote_url(
    runner: &GitRunner,
    repo_path: &Path,
    remote: Option<&str>,
) -> Option<String> {
    let remote_name = remote
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("origin");
    let out = runner
        .run_args(
            repo_path,
            vec!["remote".into(), "get-url".into(), remote_name.into()],
        )
        .await
        .ok()?;
    let url = out.stdout_str().trim().to_string();
    if url.is_empty() {
        None
    } else {
        Some(url)
    }
}

/// Classifies stderr output from a failed Git remote command into an authentication hint.
pub fn classify_git_auth_error(stderr: &str) -> Option<&'static str> {
    let lower = stderr.to_ascii_lowercase();

    if lower.contains("host key verification failed") {
        return Some("ssh_host_key");
    }

    if lower.contains("permission denied (publickey")
        || lower.contains("permission denied (keyboard-interactive")
        || lower.contains("permission denied (gssapi")
        || lower.contains("no such identity")
        || (lower.contains("load key")
            && (lower.contains("invalid format") || lower.contains("bad permissions")))
        || (lower.contains("could not read from remote repository")
            && (lower.contains("permission denied")
                || lower.contains("publickey")
                || lower.contains("ssh")))
    {
        return Some("ssh");
    }

    if lower.contains("could not read username")
        || lower.contains("could not read password")
        || lower.contains("authentication failed")
        || lower.contains("invalid username or password")
        || lower.contains("invalid username or token")
        || lower.contains("http basic: access denied")
        || lower.contains("returned error: 401")
        || lower.contains("returned error: 403")
        || lower.contains("terminal prompts disabled")
        || lower.contains("logon failed")
        || lower.contains("remote: unauthorized")
        || lower.contains("password authentication was removed")
    {
        return Some("https");
    }

    None
}

/// Persists a custom SSH key command on a newly cloned repository when requested.
pub async fn persist_repo_ssh_command(
    runner: &GitRunner,
    repo_path: &Path,
    ssh_cmd: &str,
) -> AppResult<()> {
    if ssh_cmd.trim().is_empty() {
        return Err(AppError::InvalidInput("SSH command cannot be empty".into()));
    }
    runner
        .run_args(
            repo_path,
            vec![
                "config".into(),
                "--local".into(),
                "core.sshCommand".into(),
                ssh_cmd.to_string(),
            ],
        )
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_https_and_ssh_auth_errors() {
        assert_eq!(
            classify_git_auth_error("fatal: could not read Username for 'https://github.com': terminal prompts disabled"),
            Some("https")
        );
        assert_eq!(
            classify_git_auth_error("remote: HTTP Basic: Access denied. The provided password or token is incorrect"),
            Some("https")
        );
        assert_eq!(
            classify_git_auth_error("fatal: unable to access 'https://git.example.com/a/b.git/': The requested URL returned error: 403"),
            Some("https")
        );
        assert_eq!(
            classify_git_auth_error("git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository."),
            Some("ssh")
        );
        assert_eq!(
            classify_git_auth_error("Host key verification failed.\nfatal: Could not read from remote repository."),
            Some("ssh_host_key")
        );
        assert_eq!(
            classify_git_auth_error("fatal: repository '/tmp/nope' does not exist"),
            None
        );
    }

    #[test]
    fn parses_http_credential_targets() {
        assert_eq!(
            parse_http_credential_target("https://github.com/org/repo.git"),
            Some(("https".into(), "github.com".into()))
        );
        assert_eq!(
            parse_http_credential_target("http://alice@git.corp.local:8080/team/proj.git"),
            Some(("http".into(), "git.corp.local:8080".into()))
        );
        assert_eq!(parse_http_credential_target("git@github.com:org/repo.git"), None);
    }

    #[test]
    fn askpass_guard_creates_and_cleans_up_script() {
        let input = GitAuthInput {
            username: Some("neo".into()),
            password: Some("ghp_secret".into()),
            save_credentials: Some(true),
            ssh_key_path: Some("/Users/neo/.ssh/id_ed25519".into()),
            ssh_passphrase: None,
            accept_new_host_key: Some(true),
        };
        let script_path;
        {
            let guard = AuthEnvGuard::prepare(Some(&input)).unwrap();
            let p = PathBuf::from(guard.env.get("GIT_ASKPASS").unwrap());
            assert!(p.exists());
            assert_eq!(guard.env.get("GITMAN_AUTH_USER").map(String::as_str), Some("neo"));
            assert_eq!(
                guard.env.get("GITMAN_AUTH_PASS").map(String::as_str),
                Some("ghp_secret")
            );
            let ssh = guard.env.get("GIT_SSH_COMMAND").unwrap();
            assert!(ssh.contains("id_ed25519"));
            assert!(ssh.contains("StrictHostKeyChecking=accept-new"));
            assert!(ssh.contains("IdentitiesOnly=yes"));
            script_path = p;
        }
        assert!(!script_path.exists());
    }
}

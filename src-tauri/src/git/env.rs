use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
#[cfg(target_os = "macos")]
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitEnvInfo {
    pub git_path: String,
    pub version: String,
    pub version_ok: bool,
    pub path_env: String,
}

#[cfg(target_os = "windows")]
pub fn apply_no_window(cmd: &mut tokio::process::Command) {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
pub fn apply_no_window(_cmd: &mut tokio::process::Command) {}

#[cfg(target_os = "windows")]
pub fn apply_no_window_std(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
pub fn apply_no_window_std(_cmd: &mut Command) {}

/// Prevent macOS child processes (login shells, git hooks, node, etc.) from
/// inheriting our bundle's LaunchServices identity and hijacking Dock check-in.
pub fn sanitize_child_env_std(cmd: &mut Command) {
    #[cfg(target_os = "macos")]
    {
        cmd.env_remove("__CFBundleIdentifier");
        cmd.env_remove("XPC_SERVICE_NAME");
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = cmd;
    }
}

pub fn sanitize_child_env_tokio(cmd: &mut tokio::process::Command) {
    #[cfg(target_os = "macos")]
    {
        cmd.env_remove("__CFBundleIdentifier");
        cmd.env_remove("XPC_SERVICE_NAME");
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = cmd;
    }
}

pub fn merge_path_lists(primary: &str, extra: &str) -> String {
    let sep = if cfg!(target_os = "windows") { ';' } else { ':' };
    let mut parts: Vec<String> = Vec::new();
    for src in [primary, extra] {
        for seg in src.split(sep) {
            let s = seg.trim();
            if !s.is_empty() && !parts.iter().any(|x| x == s) {
                parts.push(s.to_string());
            }
        }
    }
    parts.join(&sep.to_string())
}

/// Fast, subprocess-free PATH resolution suitable for immediate startup on macOS GUI launches
/// (Finder omits Homebrew and user tool paths).
pub fn resolve_base_path() -> String {
    let current = std::env::var("PATH").unwrap_or_default();

    #[cfg(target_os = "macos")]
    {
        let mut parts: Vec<String> = Vec::new();
        for p in [
            "/opt/homebrew/bin",
            "/opt/homebrew/sbin",
            "/usr/local/bin",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ] {
            parts.push(p.to_string());
        }
        if let Some(home) = dirs::home_dir() {
            for rel in [
                ".local/bin",
                ".cargo/bin",
                ".volta/bin",
                ".fnm/current/bin",
                ".asdf/shims",
                ".mise/shims",
            ] {
                let candidate = home.join(rel);
                if candidate.is_dir() {
                    let s = candidate.to_string_lossy().to_string();
                    if !parts.iter().any(|x| x == &s) {
                        parts.push(s);
                    }
                }
            }
        }
        merge_path_lists(&parts.join(":"), &current)
    }

    #[cfg(not(target_os = "macos"))]
    {
        current
    }
}

/// Non-interactive login shell PATH probe for background enrichment only (never runs `-i` / `.zshrc`).
pub fn probe_login_shell_path() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("/bin/zsh");
        cmd.args(["-lc", "printf %s \"$PATH\""])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        sanitize_child_env_std(&mut cmd);

        let mut child = cmd.spawn().ok()?;
        let deadline = Instant::now() + Duration::from_millis(1500);
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    if !status.success() {
                        return None;
                    }
                    let out = child.wait_with_output().ok()?;
                    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    return if text.is_empty() { None } else { Some(text) };
                }
                Ok(None) => {
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return None;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(_) => return None,
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

pub fn discover_git(custom_path: Option<&str>) -> AppResult<GitEnvInfo> {
    discover_git_with_path(custom_path, resolve_base_path())
}

pub fn discover_git_with_path(custom_path: Option<&str>, path_env: String) -> AppResult<GitEnvInfo> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(custom) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        candidates.push(PathBuf::from(custom));
    }

    candidates.push(PathBuf::from("git"));

    #[cfg(target_os = "macos")]
    {
        candidates.push(PathBuf::from("/opt/homebrew/bin/git"));
        candidates.push(PathBuf::from("/usr/local/bin/git"));
        candidates.push(PathBuf::from("/usr/bin/git"));
    }

    #[cfg(target_os = "windows")]
    {
        candidates.push(PathBuf::from(r"C:\Program Files\Git\cmd\git.exe"));
        candidates.push(PathBuf::from(r"C:\Program Files\Git\bin\git.exe"));
        candidates.push(PathBuf::from(r"C:\Program Files (x86)\Git\cmd\git.exe"));
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            candidates.push(Path::new(&local).join(r"Programs\Git\cmd\git.exe"));
        }
    }

    for candidate in candidates {
        let mut cmd = Command::new(&candidate);
        cmd.arg("--version")
            .env("PATH", &path_env)
            .env("LC_ALL", "C")
            .stdin(Stdio::null());
        apply_no_window_std(&mut cmd);
        sanitize_child_env_std(&mut cmd);

        if let Ok(out) = cmd.output() {
            if out.status.success() {
                let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let resolved = resolve_executable_str(&candidate, &path_env);
                let version_ok = parse_git_version_ok(&raw);
                return Ok(GitEnvInfo {
                    git_path: resolved,
                    version: raw,
                    version_ok,
                    path_env,
                });
            }
        }
    }

    Err(AppError::GitNotFound(
        "Unable to locate a working git executable (>= 2.30 required).".into(),
    ))
}

fn resolve_executable_str(candidate: &Path, path_env: &str) -> String {
    if candidate.is_absolute() {
        return candidate.to_string_lossy().to_string();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = Command::new("/usr/bin/which");
        cmd.arg(candidate)
            .env("PATH", path_env)
            .stdin(Stdio::null());
        sanitize_child_env_std(&mut cmd);
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !s.is_empty() {
                    return s;
                }
            }
        }
    }
    let _ = path_env;
    candidate.to_string_lossy().to_string()
}

pub fn parse_git_version_ok(version_line: &str) -> bool {
    // e.g. "git version 2.39.5 (Apple Git-154)" or "git version 2.45.0.windows.1"
    let token = version_line
        .split_whitespace()
        .find(|t| t.chars().next().is_some_and(|c| c.is_ascii_digit()));
    let Some(ver) = token else { return false };
    let mut nums = ver.split('.').filter_map(|p| p.parse::<u32>().ok());
    let major = nums.next().unwrap_or(0);
    let minor = nums.next().unwrap_or(0);
    (major > 2) || (major == 2 && minor >= 30)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_git_versions() {
        assert!(parse_git_version_ok("git version 2.39.5 (Apple Git-154)"));
        assert!(parse_git_version_ok("git version 2.45.0.windows.1"));
        assert!(parse_git_version_ok("git version 3.0.0"));
        assert!(!parse_git_version_ok("git version 2.29.0"));
        assert!(!parse_git_version_ok("unknown"));
    }

    #[test]
    fn merges_path_lists_without_duplicates() {
        let sep = if cfg!(target_os = "windows") { ";" } else { ":" };
        let primary = format!("/opt/homebrew/bin{sep}/usr/bin");
        let extra = format!("/usr/bin{sep}/usr/local/bin");
        let expected = format!("/opt/homebrew/bin{sep}/usr/bin{sep}/usr/local/bin");
        let merged = merge_path_lists(&primary, &extra);
        assert_eq!(merged, expected);
    }
}

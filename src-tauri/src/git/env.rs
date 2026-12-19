use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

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

/// Resolve enriched PATH on macOS GUI launches (Finder omits Homebrew paths).
pub fn resolve_enriched_path() -> String {
    let current = std::env::var("PATH").unwrap_or_default();

    #[cfg(target_os = "macos")]
    {
        let mut parts: Vec<String> = Vec::new();
        for p in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
            if !parts.iter().any(|x| x == p) {
                parts.push(p.to_string());
            }
        }
        // Probe login shell once to inherit nvm/asdf/ssh/gpg paths
        if let Ok(out) = Command::new("/bin/zsh")
            .args(["-ilc", "printf %s \"$PATH\""])
            .output()
        {
            if out.status.success() {
                let shell_path = String::from_utf8_lossy(&out.stdout);
                for seg in shell_path.split(':') {
                    let s = seg.trim();
                    if !s.is_empty() && !parts.iter().any(|x| x == s) {
                        parts.push(s.to_string());
                    }
                }
            }
        }
        for seg in current.split(':') {
            let s = seg.trim();
            if !s.is_empty() && !parts.iter().any(|x| x == s) {
                parts.push(s.to_string());
            }
        }
        parts.join(":")
    }

    #[cfg(not(target_os = "macos"))]
    {
        current
    }
}

pub fn discover_git(custom_path: Option<&str>) -> AppResult<GitEnvInfo> {
    let path_env = resolve_enriched_path();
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
        cmd.arg("--version");
        cmd.env("PATH", &path_env);
        cmd.env("LC_ALL", "C");
        apply_no_window_std(&mut cmd);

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
        if let Ok(out) = Command::new("/usr/bin/which")
            .arg(candidate)
            .env("PATH", path_env)
            .output()
        {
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
}

use crate::error::{AppError, AppResult};
use crate::git::runner::{GitRunner, RunOptions};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmoduleInfo {
    pub name: String,
    pub path: String,
    pub full_path: String,
    pub url: Option<String>,
    pub branch: Option<String>,
    pub oid: String,
    pub short_oid: String,
    pub describe: Option<String>,
    /// "clean" | "uninitialized" | "modified" | "conflict"
    pub state: String,
    pub initialized: bool,
}

#[derive(Default)]
struct GitmodulesEntry {
    name: String,
    path: Option<String>,
    url: Option<String>,
    branch: Option<String>,
}

fn parse_gitmodules_config_list(raw: &str) -> HashMap<String, GitmodulesEntry> {
    let mut by_name: HashMap<String, GitmodulesEntry> = HashMap::new();
    for line in raw.lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let Some(rest) = key.strip_prefix("submodule.") else {
            continue;
        };
        let Some((name, field)) = rest.rsplit_once('.') else {
            continue;
        };
        let entry = by_name.entry(name.to_string()).or_insert_with(|| GitmodulesEntry {
            name: name.to_string(),
            ..Default::default()
        });
        match field {
            "path" => entry.path = Some(value.to_string()),
            "url" => entry.url = Some(value.to_string()),
            "branch" => entry.branch = Some(value.to_string()),
            _ => {}
        }
    }

    let mut by_path: HashMap<String, GitmodulesEntry> = HashMap::new();
    for (_, entry) in by_name {
        if let Some(ref p) = entry.path {
            by_path.insert(p.clone(), entry);
        }
    }
    by_path
}

fn parse_submodule_status_lines(
    raw: &str,
    repo_path: &Path,
    meta_by_path: &HashMap<String, GitmodulesEntry>,
) -> Vec<SubmoduleInfo> {
    let mut list = Vec::new();
    for line in raw.lines() {
        if line.len() < 43 {
            continue;
        }
        let mut chars = line.chars();
        let Some(prefix) = chars.next() else {
            continue;
        };
        let state = match prefix {
            '-' => "uninitialized",
            '+' => "modified",
            'U' => "conflict",
            ' ' => "clean",
            _ => continue,
        };
        let after_prefix = &line[prefix.len_utf8()..];
        let Some((oid, rest)) = after_prefix.split_once(' ') else {
            continue;
        };
        let rest = rest.trim_end_matches('\r');
        if rest.is_empty() {
            continue;
        }

        let (path, describe) = if meta_by_path.contains_key(rest) {
            (rest.to_string(), None)
        } else if let Some(stripped) = rest.strip_suffix(')') {
            if let Some((p, desc)) = stripped.rsplit_once(" (") {
                (p.to_string(), Some(desc.to_string()))
            } else {
                (rest.to_string(), None)
            }
        } else {
            (rest.to_string(), None)
        };

        let meta = meta_by_path.get(&path);
        let name = meta
            .map(|m| m.name.clone())
            .unwrap_or_else(|| path.clone());
        let url = meta.and_then(|m| m.url.clone());
        let branch = meta.and_then(|m| m.branch.clone());
        let full_buf = repo_path.join(&path);
        let initialized = state != "uninitialized" && full_buf.join(".git").exists();
        let short_oid: String = oid.chars().take(7).collect();

        list.push(SubmoduleInfo {
            name,
            path,
            full_path: full_buf.to_string_lossy().to_string(),
            url,
            branch,
            oid: oid.to_string(),
            short_oid,
            describe,
            state: state.to_string(),
            initialized,
        });
    }
    list
}

pub async fn list_submodules(runner: &GitRunner, repo_path: &Path) -> AppResult<Vec<SubmoduleInfo>> {
    let gitmodules = repo_path.join(".gitmodules");
    if !gitmodules.exists() {
        return Ok(Vec::new());
    }

    let meta_by_path = match runner
        .run_args(
            repo_path,
            vec![
                "config".into(),
                "--file".into(),
                ".gitmodules".into(),
                "--list".into(),
            ],
        )
        .await
    {
        Ok(out) => parse_gitmodules_config_list(&out.stdout_str()),
        Err(_) => HashMap::new(),
    };

    let status_out = match runner
        .run_args(
            repo_path,
            vec!["submodule".into(), "status".into(), "--recursive".into()],
        )
        .await
    {
        Ok(out) => out,
        Err(_) => {
            runner
                .run_args(repo_path, vec!["submodule".into(), "status".into()])
                .await?
        }
    };

    Ok(parse_submodule_status_lines(
        &status_out.stdout_str(),
        repo_path,
        &meta_by_path,
    ))
}

pub async fn update_submodules_stream<F>(
    runner: &GitRunner,
    repo_path: &Path,
    path: Option<&str>,
    init: bool,
    recursive: bool,
    remote: bool,
    cancel: Option<CancellationToken>,
    on_line: F,
) -> AppResult<()>
where
    F: FnMut(String) + Send,
{
    let mut args = vec!["submodule".into(), "update".into()];
    if init {
        args.push("--init".into());
    }
    if recursive {
        args.push("--recursive".into());
    }
    if remote {
        args.push("--remote".into());
    }
    if let Some(p) = path.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--".into());
        args.push(p.into());
    }

    let opts = RunOptions {
        cwd: Some(repo_path),
        args,
        cancel,
        ..Default::default()
    };
    runner.run_streaming(opts, on_line).await?;
    Ok(())
}

pub async fn sync_submodules(
    runner: &GitRunner,
    repo_path: &Path,
    path: Option<&str>,
    recursive: bool,
) -> AppResult<String> {
    let mut args = vec!["submodule".into(), "sync".into()];
    if recursive {
        args.push("--recursive".into());
    }
    if let Some(p) = path.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--".into());
        args.push(p.into());
    }
    let out = runner.run_args(repo_path, args).await?;
    let msg = out.stdout_str().trim().to_string();
    Ok(if msg.is_empty() {
        out.stderr.trim().to_string()
    } else {
        msg
    })
}

pub async fn deinit_submodule(
    runner: &GitRunner,
    repo_path: &Path,
    path: &str,
    force: bool,
) -> AppResult<String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Submodule path cannot be empty".into()));
    }
    let mut args = vec!["submodule".into(), "deinit".into()];
    if force {
        args.push("--force".into());
    }
    args.push("--".into());
    args.push(trimmed.into());
    let out = runner.run_args(repo_path, args).await?;
    let msg = out.stdout_str().trim().to_string();
    Ok(if msg.is_empty() {
        out.stderr.trim().to_string()
    } else {
        msg
    })
}

pub async fn add_submodule_stream<F>(
    runner: &GitRunner,
    repo_path: &Path,
    url: &str,
    path: Option<&str>,
    branch: Option<&str>,
    cancel: Option<CancellationToken>,
    on_line: F,
) -> AppResult<()>
where
    F: FnMut(String) + Send,
{
    let trimmed_url = url.trim();
    if trimmed_url.is_empty() {
        return Err(AppError::InvalidInput("Submodule URL cannot be empty".into()));
    }
    let mut args = vec!["submodule".into(), "add".into()];
    if let Some(b) = branch.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("-b".into());
        args.push(b.into());
    }
    args.push("--".into());
    args.push(trimmed_url.into());
    if let Some(p) = path.map(str::trim).filter(|s| !s.is_empty()) {
        args.push(p.into());
    }
    let opts = RunOptions {
        cwd: Some(repo_path),
        args,
        cancel,
        ..Default::default()
    };
    runner.run_streaming(opts, on_line).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gitmodules_and_status_lines() {
        let cfg = "\
submodule.libs/core.path=libs/core
submodule.libs/core.url=https://example.com/core.git
submodule.libs/core.branch=main
submodule.vendor/ui kit.path=vendor/ui kit
submodule.vendor/ui kit.url=git@github.com:org/ui-kit.git
";
        let meta = parse_gitmodules_config_list(cfg);
        assert_eq!(meta.len(), 2);
        assert_eq!(meta["libs/core"].url.as_deref(), Some("https://example.com/core.git"));
        assert_eq!(meta["libs/core"].branch.as_deref(), Some("main"));
        assert_eq!(meta["vendor/ui kit"].name, "vendor/ui kit");

        let status = "\
-1111111111111111111111111111111111111111 libs/core
+2222222222222222222222222222222222222222 vendor/ui kit (heads/main)
 3333333333333333333333333333333333333333 nested/sub (v1.2.3)
U4444444444444444444444444444444444444444 conflict/sub
";
        let items = parse_submodule_status_lines(status, Path::new("/repo"), &meta);
        assert_eq!(items.len(), 4);

        assert_eq!(items[0].state, "uninitialized");
        assert_eq!(items[0].path, "libs/core");
        assert_eq!(items[0].short_oid, "1111111");
        assert_eq!(items[0].url.as_deref(), Some("https://example.com/core.git"));
        assert_eq!(items[0].describe, None);

        assert_eq!(items[1].state, "modified");
        assert_eq!(items[1].path, "vendor/ui kit");
        assert_eq!(items[1].describe.as_deref(), Some("heads/main"));

        assert_eq!(items[2].state, "clean");
        assert_eq!(items[2].path, "nested/sub");
        assert_eq!(items[2].describe.as_deref(), Some("v1.2.3"));

        assert_eq!(items[3].state, "conflict");
        assert_eq!(items[3].path, "conflict/sub");
    }
}

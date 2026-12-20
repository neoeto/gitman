<div align="center">
  <img src="src-tauri/icons/128x128.png" alt="GitMan Icon" width="96" height="96" />
  <h1>GitMan</h1>
  <p>A fast, cross-platform, lightweight Git desktop client crafted with Liquid Glass aesthetics.</p>

  <p>
    <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
  </p>

  <p>
    <a href="https://github.com/neoeto/gitman/releases"><img src="https://img.shields.io/github/v/release/neoeto/gitman?include_prereleases&style=flat-square" alt="Latest Release" /></a>
    <img src="https://img.shields.io/badge/Tauri-2.x-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/SolidJS-1.9-2C4F7C?style=flat-square&logo=solid&logoColor=white" alt="SolidJS" />
    <img src="https://img.shields.io/badge/Rust-1.78+-DEA584?style=flat-square&logo=rust&logoColor=white" alt="Rust" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-6366F1?style=flat-square" alt="Platforms" />
  </p>
</div>

---

## Overview

**GitMan** is a modern, native-feeling Git GUI built with **Tauri 2**, **Rust**, and **SolidJS**. It combines pure-Rust repository inspection (`gix`) with native Git CLI reliability to deliver snappy performance, a small installer footprint, and a clean Liquid Glass interface across macOS, Windows, and Linux.

---

## Features

### Multi-Repository & Workspace Management
- **Multi-Tab Workspace**: Keep multiple repositories and worktrees open side by side with persisted tabs.
- **Groups, Favorites & Drag-and-Drop**: Organize repositories into color-coded groups, pin favorites, reorder via drag-and-drop, and switch sort modes.
- **Batch Folder Scan & Clone**: Recursively scan local directories to bulk-import Git repos, relocate moved repos, or clone from URL with branch/depth/submodule options.
- **Live Status Badges**: Background summaries show current branch, ahead/behind counts, dirty file counts, and conflict indicators.

### Changes, Staging & Commit Assistant
- **Tree & Flat File Views**: Browse staged, unstaged, untracked, and conflicted files in a compacted directory tree or flat list, with path filtering and folder-level batch stage/unstage/discard.
- **Fine-Grained Staging**: Stage, unstage, or discard individual files, hunks, or selected lines.
- **Rich Diff Viewer**: Unified and split diff modes with lazy-loaded syntax highlighting (CodeMirror 6 / Lezer) and inline word-level diff highlights.
- **Commit Helpers**: Conventional Commits quick prefix bar, automatic `commit.template` / `.gitmessage` loading, recent commit message reuse, amend, sign-off (`-s`), and skip-hooks (`--no-verify`).

### Commit History, Code Search & Patches
- **Interactive Commit Graph**: High-speed commit graph powered by pure-Rust `gix` with lazy pagination, branch/tag/worktree badges, and scope filtering (`All`, `HEAD`, or specific ref).
- **Deep Search**: Search commits by message, author, file path, code change Pickaxe (`-S`), or diff regex (`-G`).
- **Commit Comparison & File Timeline**: Compare any two commits/refs side by side, inspect single-file history with rename tracking, and view line-by-line Git Blame.
- **History Actions**: Multi-select commits to squash or drop, reword messages, cherry-pick, revert, reset (`soft`/`mixed`/`hard`), tag, and export/apply `.patch` files.

### Interactive Rebase, 3-Way Conflicts & Visual Bisect
- **Visual Interactive Rebase**: Reorder commits via drag-and-drop and edit multi-commit `reword` / `squash` messages in a clean modal workflow.
- **3-Way Conflict Resolver**: Built-in 3-pane merge editor (`Ours` / `Result` / `Theirs`) with CodeMirror 6, word-level diff highlighting, fullscreen focus mode, and one-click handoff to an external `mergetool`.
- **Visual Git Bisect**: Guided operation banner, right-click `good` / `bad` / `skip` marking directly in History, remaining step indicator, and automatic culprit commit badge.

### Checked-Out Files Browser
- **Virtualized Repository Tree**: Smoothly browse tracked and untracked files in large repositories with instant path filtering.
- **Syntax-Highlighted Code Preview**: Inspect working-tree files with on-demand language loading and jump directly to File History, Blame, or the OS file manager.

### Branches, Remotes, Stashes, Worktrees & Submodules
- **Refs & Remote Auth**: Manage local/remote branches, tags, and remotes; built-in authentication dialog for HTTPS credentials/tokens and SSH passphrases with automatic retry on failure.
- **Stash Explorer**: Save full or partial (file/folder) stashes, search stashes, inspect visual per-file diffs before applying, or turn a stash into a new branch.
- **First-Class Worktrees**: Add, open as tab, lock/unlock, move, remove, prune, and repair worktrees—plus one-click jump when a branch is already checked out in another worktree.
- **Submodules**: View submodule status in the sidebar, initialize/update, sync, deinit, add new submodules, or open them in a new tab.

### Liquid Glass UI & Developer Ergonomics
- **Customizable Appearance**: Switch between **Liquid Glass**, **Frosted**, and **Solid** surface styles; **Light**, **Dark**, and **System** themes; plus preset gradients, solid colors, or custom background images with opacity & blur controls.
- **Bilingual Interface**: Built-in **English** and **简体中文** localization.
- **Live Git Console Drawer**: Collapsible bottom console streaming executed Git commands, duration, exit codes, and stdout/stderr output.
- **Real-Time File Watcher**: Automatically refreshes status and views when working-tree files or refs change externally.

---

## Download & Installation

Pre-built installers for macOS, Windows, and Linux are published on the [GitHub Releases](https://github.com/neoeto/gitman/releases) page.

> **Note on code signing**: Releases are currently built without paid Apple Developer / Windows OV·EV commercial certificates, so the OS may display a security warning on first launch. You can verify file integrity using the `SHA256SUMS.txt` attached to each release.

- **macOS (`.dmg`)**:
  - Apple Silicon (M1–M4): `GitMan_<version>_aarch64.dmg`
  - Intel Mac: `GitMan_<version>_x64.dmg`
  - If macOS reports the app is damaged or from an unidentified developer after dragging `GitMan.app` to `/Applications`, run once:
    ```bash
    xattr -cr /Applications/GitMan.app
    ```
- **Windows (`.exe` / `.msi`)**:
  - x64: `GitMan_<version>_x64-setup.exe` or `GitMan_<version>_x64_en-US.msi`
  - ARM64: `GitMan_<version>_arm64-setup.exe`
  - If Windows SmartScreen appears, click **More info** → **Run anyway**.
- **Linux (`.deb` / `.rpm` / `.AppImage`)**:
  - Debian / Ubuntu: `sudo apt install ./GitMan_<version>_amd64.deb`
  - Fedora / RHEL: `sudo dnf install ./GitMan-<version>-1.x86_64.rpm`
  - AppImage: `chmod +x GitMan_<version>_amd64.AppImage && ./GitMan_<version>_amd64.AppImage`

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘ / Ctrl + K` | Open Command Palette |
| `⌘ / Ctrl + ,` | Open Settings |
| `⌘ / Ctrl + \` | Toggle Sidebar |
| `⌘ / Ctrl + J` | Toggle Git Command Console |
| `⌘ / Ctrl + R` | Refresh Active Repository |
| `⌘ / Ctrl + Shift + F` | Fetch |
| `⌘ / Ctrl + Shift + L` | Pull |
| `⌘ / Ctrl + Shift + P` | Push |
| `Esc` | Close active modal / exit fullscreen conflict editor |

---

## Tech Stack

- **Desktop Runtime**: [Tauri 2](https://v2.tauri.app/) + `window-vibrancy`
- **Backend**: Rust (`tokio`, `gix` / gitoxide, `notify` + `notify-debouncer-mini`, `dashmap`, `lru`)
- **Frontend**: [SolidJS](https://www.solidjs.com/), TypeScript, [Tailwind CSS v4](https://tailwindcss.com/), [Vite](https://vite.dev/)
- **Editor & Virtualization**: [CodeMirror 6](https://codemirror.net/), `@lezer/highlight`, `@tanstack/solid-virtual`, `lucide-solid`

---

## Local Development

### Prerequisites

- **Node.js** `>= 22` and **pnpm** `10`
- **Rust** `>= 1.78` (`rustup` / `cargo`)
- **Git** installed and available in `PATH` (or configured via custom Git path in Settings)
- **Linux only** (Ubuntu / Debian):
  ```bash
  sudo apt-get update
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev \
    libappindicator3-dev \
    librsvg2-dev \
    patchelf \
    libssl-dev \
    rpm
  ```

### Commands

```bash
# Install frontend dependencies
pnpm install

# Launch the desktop app in development mode
pnpm tauri dev

# Frontend typecheck & production bundle
pnpm typecheck
pnpm build

# Run Rust unit & integration tests
cargo test --manifest-path src-tauri/Cargo.toml

# Build native installers for the current OS
pnpm tauri build
```

---

## Releasing & CI/CD

Releases are automated via [`.github/workflows/release.yml`](./.github/workflows/release.yml) for macOS (`arm64` / `x64`), Windows (`x64` / `arm64`), and Linux (`x64`):

1. **Tag push**: Pushing any `v*` tag (e.g. `git tag v0.1.2 && git push origin v0.1.2`) automatically syncs the version across `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock` via [`scripts/sync-version.mjs`](./scripts/sync-version.mjs), builds all platform installers, generates `SHA256SUMS.txt`, and publishes a GitHub Release.
2. **Manual dispatch**: You can also trigger the workflow via `workflow_dispatch` with an optional `tag_name`, `publish_release`, and `prerelease` flag.
3. **Optional self-signed certificates**: Use [`scripts/generate-self-signed-certs.sh`](./scripts/generate-self-signed-certs.sh) to generate consistent self-signed certificates for CI signing if official developer certificates are not configured.

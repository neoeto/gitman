<div align="center">
  <img src="src-tauri/icons/128x128.png" alt="GitMan 图标" width="96" height="96" />
  <h1>GitMan</h1>
  <p>一款跨平台、轻量高性能、采用液态玻璃（Liquid Glass）视觉风格的桌面端 Git 客户端。</p>

  <p>
    <a href="./README.md">English</a> · <strong>简体中文</strong>
  </p>

  <p>
    <a href="https://github.com/neoeto/gitman/releases"><img src="https://img.shields.io/github/v/release/neoeto/gitman?include_prereleases&style=flat-square" alt="最新版本" /></a>
    <img src="https://img.shields.io/badge/Tauri-2.x-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/SolidJS-1.9-2C4F7C?style=flat-square&logo=solid&logoColor=white" alt="SolidJS" />
    <img src="https://img.shields.io/badge/Rust-1.78+-DEA584?style=flat-square&logo=rust&logoColor=white" alt="Rust" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-6366F1?style=flat-square" alt="支持平台" />
  </p>
</div>

---

## 项目简介

**GitMan** 是一款基于 **Tauri 2**、**Rust** 与 **SolidJS** 构建的现代跨平台 Git 图形客户端。后端结合纯 Rust 的 `gix`（gitoxide）高速仓库读取能力与原生 Git CLI 的完整兼容性，在保持极小安装包体积与流畅响应的同时，为 macOS、Windows 与 Linux 提供统一精致的液态玻璃交互体验。

---

## 核心特性

### 多仓库与工作区管理
- **多标签页工作区**：同时打开多个仓库与工作树并自动持久化标签状态。
- **分组、收藏与拖拽排序**：支持自定义彩色仓库分组、收藏置顶、拖拽调整顺序与多种排序方式。
- **批量扫描导入与克隆**：递归扫描本地目录一键批量导入 Git 仓库、支持失联仓库重新定位，以及支持指定分支/深度/子模块的 URL 克隆。
- **实时状态徽标**：后台聚合展示各仓库当前分支、领先/落后提交数、未提交改动数与冲突状态。

### 变更视图、细粒度暂存与提交辅助
- **目录树与列表双视图**：以紧凑目录树或平铺列表查看已暂存、未暂存、未跟踪与冲突文件，支持路径搜索以及按目录批量暂存/取消暂存/丢弃。
- **块级与行级暂存**：支持按文件、按 Hunk（代码块）或勾选指定代码行进行暂存、取消暂存与丢弃。
- **语法与词级高亮 Diff**：支持 Unified 与 Split 双栏对比视图，集成 CodeMirror 6 / Lezer 按需语法高亮与行内词级差异高亮。
- **提交信息辅助**：内置 Conventional Commits 快捷前缀、自动读取 `commit.template` / `.gitmessage` 模板、最近提交信息一键复用，支持 Amend、Sign-off（`-s`）与跳过钩子（`--no-verify`）。

### 提交历史图谱、代码搜索与 Patch
- **高速分支图谱**：基于纯 Rust `gix` 实现的提交历史图谱与分页加载，直观展示分支、标签与工作树徽章，支持按全部/当前 HEAD/指定引用筛选。
- **多维历史检索**：支持按提交信息、作者、文件路径，以及按代码变动内容（Pickaxe `-S` 与 Diff 正则 `-G`）搜索。
- **任意版本对比与单文件时间线**：支持任意两次提交/引用之间的文件差异对比、带重命名追踪的单文件历史时间线弹窗以及逐行 Git Blame 视图。
- **历史编辑与补丁**：支持多选提交执行 Squash / Drop、修改提交说明（Reword）、Cherry-pick、Revert、Reset（`soft`/`mixed`/`hard`）、打标签以及导出/应用 `.patch` 补丁。

### 交互式变基、三栏冲突解决与可视化二分排查
- **交互式变基（Interactive Rebase）**：支持拖拽调整提交顺序以及多条提交的多行 `reword` / `squash` 编辑。
- **三栏冲突解决器**：内置 `Ours` / `Result` / `Theirs` 三栏可视化合并编辑器（CodeMirror 6），支持三栏词级差异高亮、全屏专注模式，以及一键调用外部 `mergetool`。
- **可视化 Git Bisect**：提供顶部操作引导栏、历史记录右键标记 `good` / `bad` / `skip`、剩余步数提示与罪魁提交高亮徽章。

### 文件视图（工作区代码浏览）
- **虚拟化目录树**：支持大型仓库已跟踪与未跟踪文件的流畅目录树浏览与实时路径过滤。
- **高亮代码预览**：按需加载语言解析器实现语法高亮预览，并可一键联动查看单文件历史、Blame 或在系统文件管理器中定位。

### 分支、远程认证、储藏、Worktree 与 Submodule
- **引用管理与远程鉴权**：完整支持本地/远程分支、标签与远程仓库管理；内置 HTTPS 账号/Token 与 SSH 私钥口令认证弹窗，鉴权失败自动重试。
- **可视化储藏（Stash）**：支持整库或按文件/目录局部储藏、储藏搜索、逐文件 Diff 预览、应用/删除及一键转为新分支。
- **一等公民 Worktree 支持**：支持新增、新标签打开、锁定/解锁、移动、移除、清理与修复工作树；当分支已在另一工作树检出时支持一键跳转。
- **Submodule 子模块管理**：侧边栏实时展示子模块状态，支持初始化/更新、同步、反初始化、新增子模块及新标签页打开。

### 液态玻璃界面与开发体验
- **高度可定制外观**：支持 **液态玻璃（Liquid Glass）**、**磨砂（Frosted）**、**纯色（Solid）** 三种材质，**浅色 / 深色 / 跟随系统** 主题，以及预设渐变、纯色与自定义背景图片（可调透明度与模糊度）。
- **中英双语界面**：原生内置简体中文与英文切换。
- **实时 Git 命令控制台**：底部可折叠抽屉实时记录执行的每条 Git 命令、耗时、退出码及标准输出/错误输出。
- **实时文件监听**：外部修改工作区文件或 Git 引用时自动增量同步状态与视图。

---

## 下载与安装

可在 [GitHub Releases](https://github.com/neoeto/gitman/releases) 页面下载 macOS、Windows 与 Linux 的预构建安装包。

> **签名提示**：当前发行版未使用付费 Apple Developer / Windows OV·EV 商业签名证书构建，首次打开可能会触发系统安全提示；可通过每个发行版附带的 `SHA256SUMS.txt` 校验文件完整性。

- **macOS (`.dmg`)**：
  - Apple Silicon（M1–M4）：`GitMan_<version>_aarch64.dmg`
  - Intel Mac：`GitMan_<version>_x64.dmg`
  - 将 `GitMan.app` 拖入「应用程序」后，若提示「已损坏，无法打开」或「无法验证开发者」，在终端执行一次：
    ```bash
    xattr -cr /Applications/GitMan.app
    ```
- **Windows (`.exe` / `.msi`)**：
  - x64：`GitMan_<version>_x64-setup.exe` 或 `GitMan_<version>_x64_en-US.msi`
  - ARM64：`GitMan_<version>_arm64-setup.exe`
  - 若弹出 Windows SmartScreen 提示，点击「更多信息」→「仍要运行」。
- **Linux (`.deb` / `.rpm` / `.AppImage`)**：
  - Debian / Ubuntu：`sudo apt install ./GitMan_<version>_amd64.deb`
  - Fedora / RHEL：`sudo dnf install ./GitMan-<version>-1.x86_64.rpm`
  - AppImage：`chmod +x GitMan_<version>_amd64.AppImage && ./GitMan_<version>_amd64.AppImage`

---

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `⌘ / Ctrl + K` | 打开命令面板 |
| `⌘ / Ctrl + ,` | 打开设置 |
| `⌘ / Ctrl + \` | 折叠 / 展开侧边栏 |
| `⌘ / Ctrl + J` | 打开 / 关闭 Git 命令控制台 |
| `⌘ / Ctrl + R` | 刷新当前仓库 |
| `⌘ / Ctrl + Shift + F` | 获取（Fetch） |
| `⌘ / Ctrl + Shift + L` | 拉取（Pull） |
| `⌘ / Ctrl + Shift + P` | 推送（Push） |
| `Esc` | 关闭当前弹窗 / 退出冲突编辑全屏 |

---

## 技术栈

- **桌面框架**：[Tauri 2](https://v2.tauri.app/) + `window-vibrancy`
- **后端**：Rust（`tokio`、`gix` / gitoxide、`notify` + `notify-debouncer-mini`、`dashmap`、`lru`）
- **前端**：[SolidJS](https://www.solidjs.com/)、TypeScript、[Tailwind CSS v4](https://tailwindcss.com/)、[Vite](https://vite.dev/)
- **代码编辑与虚拟滚动**：[CodeMirror 6](https://codemirror.net/)、`@lezer/highlight`、`@tanstack/solid-virtual`、`lucide-solid`

---

## 本地开发与构建

### 环境要求

- **Node.js** `>= 22` 与 **pnpm** `10`
- **Rust** `>= 1.78`（`rustup` / `cargo`）
- 已安装 **Git** 并加入 `PATH`（也可在应用设置中自定义 Git 路径）
- **仅 Linux（Ubuntu / Debian）**需安装系统依赖：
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

### 常用命令

```bash
# 安装前端依赖
pnpm install

# 启动桌面应用开发模式
pnpm tauri dev

# 前端类型检查与生产构建
pnpm typecheck
pnpm build

# 运行 Rust 单元测试与集成测试
cargo test --manifest-path src-tauri/Cargo.toml

# 构建当前平台的安装包
pnpm tauri build
```

---

## 发布与 CI/CD

项目通过 [`.github/workflows/release.yml`](./.github/workflows/release.yml) 自动构建 macOS（`arm64` / `x64`）、Windows（`x64` / `arm64`）与 Linux（`x64`）安装包：

1. **Tag 触发发布**：推送任意 `v*` 标签（如 `git tag v0.1.2 && git push origin v0.1.2`），工作流会自动调用 [`scripts/sync-version.mjs`](./scripts/sync-version.mjs) 将版本号同步至 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 和 `src-tauri/Cargo.lock`，构建全平台产物、生成 `SHA256SUMS.txt` 并发布 GitHub Release。
2. **手动触发构建**：支持通过 `workflow_dispatch` 手动传入 `tag_name`、`publish_release` 与 `prerelease` 参数执行构建或发布。
3. **可选自签名证书**：若未配置商业开发者证书，可使用 [`scripts/generate-self-signed-certs.sh`](./scripts/generate-self-signed-certs.sh) 生成固定身份的自签名证书并配置到仓库 Secrets。

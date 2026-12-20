import { batch, createSignal } from "solid-js";
import { listen } from "@tauri-apps/api/event";
import { ipc } from "@/lib/ipc";
import { tr, type I18nKey } from "@/lib/i18n";
import { promptGitAuth } from "@/stores/authStore";
import { confirmDialog } from "@/stores/dialogStore";
import type {
  AppErrorPayload,
  BisectState,
  GitAuthInput,
  GitEnvInfo,
  GitLogEntry,
  GraphRow,
  HistorySearchMode,
  ImportedBackgroundImage,
  MainView,
  OperationState,
  Preferences,
  RefItem,
  ReflogEntry,
  RemoteInfo,
  RepoChangedEvent,
  RepoEntry,
  RepoGroup,
  RepoStatus,
  StashItem,
  SubmoduleInfo,
  TabEntry,
  WorktreeInfo,
} from "@/lib/types";

export interface ToastItem {
  id: number;
  kind: "info" | "success" | "warning" | "error";
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

const defaultPrefs: Preferences = {
  theme: "system",
  glassMode: "liquid",
  lang: "zh-CN",
  diffMode: "unified",
  fontSize: 12,
  ignoreWhitespace: false,
  wordDiff: true,
  fetchPrune: true,
  customGitPath: null,
  backgroundKind: "default",
  backgroundValue: null,
  backgroundOpacity: 100,
  backgroundBlur: 0,
};

export const [gitEnv, setGitEnv] = createSignal<GitEnvInfo | null>(null);
export const [groups, setGroups] = createSignal<RepoGroup[]>([]);
export const [repos, setRepos] = createSignal<RepoEntry[]>([]);
export const [tabs, setTabs] = createSignal<TabEntry[]>([]);
export const [activeTabId, setActiveTabId] = createSignal<string | null>(null);
export const [prefs, setPrefs] = createSignal<Preferences>(defaultPrefs);
export const [customBgImage, setCustomBgImage] = createSignal<ImportedBackgroundImage | null>(null);
export const [activeView, setActiveView] = createSignal<MainView>("changes");

// Active repository data
export const [repoStatus, setRepoStatus] = createSignal<RepoStatus | null>(null);
export const [refs, setRefs] = createSignal<RefItem[]>([]);
export const [remotes, setRemotes] = createSignal<RemoteInfo[]>([]);
export const [stashes, setStashes] = createSignal<StashItem[]>([]);
export const [worktrees, setWorktrees] = createSignal<WorktreeInfo[]>([]);
export const [submodules, setSubmodules] = createSignal<SubmoduleInfo[]>([]);
export const [opState, setOpState] = createSignal<OperationState>({
  kind: "none",
  message: null,
  step: null,
  totalSteps: null,
  headName: null,
});
export const [bisectState, setBisectState] = createSignal<BisectState>({
  active: false,
  startBranch: null,
  currentOid: null,
  currentShortOid: null,
  currentSummary: null,
  badOid: null,
  goodOids: [],
  skipOids: [],
  remainingCommits: null,
  remainingSteps: null,
  culpritOid: null,
  culpritSummary: null,
});
export const [historyRows, setHistoryRows] = createSignal<GraphRow[]>([]);
export const [historyHasMore, setHistoryHasMore] = createSignal(false);
export const [historyScope, setHistoryScope] = createSignal<string>("all");
export const [historySearch, setHistorySearch] = createSignal<string>("");
export const [historySearchMode, setHistorySearchMode] =
  createSignal<HistorySearchMode>("message");
export const [historyLoading, setHistoryLoading] = createSignal(false);
export const [historyAuthor, setHistoryAuthor] = createSignal<string>("");
export const [historyFileFilter, setHistoryFileFilter] = createSignal<string>("");
export const [reflogEntries, setReflogEntries] = createSignal<ReflogEntry[]>([]);
export const [busyTask, setBusyTask] = createSignal<{ id: string; label: string; lines: string[] } | null>(null);

// Modals & UI
export const [toasts, setToasts] = createSignal<ToastItem[]>([]);
export const [paletteOpen, setPaletteOpen] = createSignal(false);
export const [settingsOpen, setSettingsOpen] = createSignal(false);
export const [cloneModalOpen, setCloneModalOpen] = createSignal(false);
export type RemotesModalState =
  | null
  | { mode: "manage" }
  | { mode: "add" }
  | { mode: "edit"; remoteName: string }
  | { mode: "delete"; remoteName: string };

export const [addWtModalOpen, setAddWtModalOpen] = createSignal(false);
export const [addSubmoduleModalOpen, setAddSubmoduleModalOpen] = createSignal(false);
export const [remotesModal, setRemotesModal] = createSignal<RemotesModalState>(null);
export const [rebaseModalOnto, setRebaseModalOnto] = createSignal<string | null>(null);
export const [blameTarget, setBlameTarget] = createSignal<{ filePath: string; rev?: string | null } | null>(null);
export const [fileHistoryTarget, setFileHistoryTarget] = createSignal<{
  filePath: string;
  initialOid?: string | null;
} | null>(null);
export const [stashPreviewTarget, setStashPreviewTarget] = createSignal<StashItem | null>(null);
export interface CompareRequest {
  seq: number;
  baseRev?: string;
  targetRev?: string;
}
export const [compareRequest, setCompareRequest] = createSignal<CompareRequest | null>(null);
export const [activeConflictFile, setActiveConflictFile] = createSignal<string | null>(null);
export const [sidebarCollapsed, setSidebarCollapsed] = createSignal(false);
export const [conflictMaximized, setConflictMaximized] = createSignal(false);
export const [consoleOpen, setConsoleOpen] = createSignal(false);
export const [gitLogs, setGitLogs] = createSignal<GitLogEntry[]>([]);
export const [consoleUnreadErrors, setConsoleUnreadErrors] = createSignal(0);

export function toggleGitConsole() {
  const next = !consoleOpen();
  setConsoleOpen(next);
  if (next) setConsoleUnreadErrors(0);
}

export async function clearGitLogs() {
  await ipc.clearGitCommandLogs().catch(() => {});
  setGitLogs([]);
  setConsoleUnreadErrors(0);
}

let compareReqSeq = 1;
export function openCommitCompare(baseRev?: string, targetRev?: string) {
  setCompareRequest({ seq: compareReqSeq++, baseRev, targetRev });
  setActiveView("history");
}

let toastSeq = 1;
export function notify(
  kind: ToastItem["kind"],
  message: string,
  actionLabel?: string,
  onAction?: () => void
) {
  const id = toastSeq++;
  setToasts((prev) => [...prev.slice(-4), { id, kind, message, actionLabel, onAction }]);
  setTimeout(() => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, kind === "error" ? 6500 : 3800);
}

export function dismissToast(id: number) {
  setToasts((prev) => prev.filter((t) => t.id !== id));
}

export function t(key: I18nKey): string {
  return tr(prefs().lang, key);
}

export function activeTab(): TabEntry | undefined {
  const id = activeTabId();
  return tabs().find((item) => item.id === id);
}

export function activeRepoPath(): string | null {
  return activeTab()?.path ?? null;
}

export function parseErr(err: unknown): AppErrorPayload {
  if (err && typeof err === "object" && "message" in err && "kind" in err) {
    return err as AppErrorPayload;
  }
  return { kind: "internal", message: String(err) };
}

export function handleError(err: unknown) {
  const parsed = parseErr(err);
  if (parsed.kind === "branch_in_use" && parsed.worktree_path && parsed.branch) {
    const targetPath = parsed.worktree_path;
    const branchName = parsed.branch;
    notify(
      "warning",
      prefs().lang === "zh-CN"
        ? `分支 '${branchName}' 已在另一工作树检出`
        : `Branch '${branchName}' is already checked out in another worktree`,
      prefs().lang === "zh-CN" ? "一键跳转" : "Jump",
      () => {
        void openPathAsTab(targetPath, true);
      }
    );
    return;
  }
  if (parsed.kind === "cancelled") {
    notify("info", prefs().lang === "zh-CN" ? "操作已取消" : "Operation cancelled");
    return;
  }
  notify("error", parsed.message);
}

export function applyDomAppearance(p: Preferences) {
  const root = document.documentElement;
  const setIfChanged = (attr: string, val: string) => {
    if (root.getAttribute(attr) !== val) root.setAttribute(attr, val);
  };
  setIfChanged("data-glass", p.glassMode);
  setIfChanged("data-theme", p.theme);
  setIfChanged("lang", p.lang);
  setIfChanged("data-has-bg", p.backgroundKind !== "default" ? "true" : "false");
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved = p.theme === "system" ? (prefersDark ? "dark" : "light") : p.theme;
  setIfChanged("data-resolved-theme", resolved);
}

export async function importCustomBackground(filePath: string) {
  try {
    const imported = await ipc.importBackgroundImage(filePath);
    setCustomBgImage(imported);
    await updatePrefs({
      backgroundKind: "image",
      backgroundValue: imported.fileName,
    });
  } catch (err) {
    handleError(err);
  }
}

export function previewPrefs(patch: Partial<Preferences>) {
  const next = { ...prefs(), ...patch };
  setPrefs(next);
  applyDomAppearance(next);
}

export async function updatePrefs(patch: Partial<Preferences>) {
  const next = { ...prefs(), ...patch };
  setPrefs(next);
  applyDomAppearance(next);
  try {
    await ipc.updatePreferences(next);
  } catch (err) {
    handleError(err);
  }
}

export async function initApp() {
  try {
    const [env, cfg] = await Promise.all([ipc.getGitEnv(), ipc.getWorkspaceConfig()]);
    setGitEnv(env);
    setGroups(cfg.groups || []);
    setRepos(cfg.repos || []);
    setTabs(cfg.tabs || []);
    setActiveTabId(cfg.activeTabId || null);
    const loadedPrefs = { ...defaultPrefs, ...(cfg.preferences || {}) };
    setPrefs(loadedPrefs);
    applyDomAppearance(loadedPrefs);

    // Load any saved custom background image asynchronously
    const bgFileName =
      loadedPrefs.backgroundKind === "image" ? loadedPrefs.backgroundValue : null;
    void ipc
      .loadBackgroundImage(bgFileName)
      .then((img) => {
        if (img) setCustomBgImage(img);
      })
      .catch(() => {});

    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      applyDomAppearance(prefs());
    });

    window.addEventListener("blur", () => document.body.classList.add("window-inactive"));
    window.addEventListener("focus", () => document.body.classList.remove("window-inactive"));

    // Keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      const hasOpenModal =
        paletteOpen() ||
        settingsOpen() ||
        cloneModalOpen() ||
        addWtModalOpen() ||
        addSubmoduleModalOpen() ||
        remotesModal() !== null ||
        rebaseModalOnto() !== null ||
        blameTarget() !== null ||
        fileHistoryTarget() !== null ||
        stashPreviewTarget() !== null;
      const targetEl = e.target as HTMLElement | null;
      const isEditableTarget =
        !!targetEl &&
        (targetEl.tagName === "INPUT" ||
          targetEl.tagName === "TEXTAREA" ||
          targetEl.tagName === "SELECT" ||
          targetEl.isContentEditable ||
          !!targetEl.closest(".cm-editor"));

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggleGitConsole();
      } else if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "r" &&
        activeRepoPath() &&
        !hasOpenModal &&
        !isEditableTarget
      ) {
        e.preventDefault();
        void refreshAllActiveRepo();
      } else if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f" &&
        activeRepoPath() &&
        !hasOpenModal &&
        !isEditableTarget
      ) {
        e.preventDefault();
        void fetchActiveRepo();
      } else if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "l" &&
        activeRepoPath() &&
        !hasOpenModal &&
        !isEditableTarget
      ) {
        e.preventDefault();
        void pullActiveRepo();
      } else if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "p" &&
        activeRepoPath() &&
        !hasOpenModal &&
        !isEditableTarget
      ) {
        e.preventDefault();
        void pushActiveRepo();
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
        setSettingsOpen(false);
        setCloneModalOpen(false);
        setAddWtModalOpen(false);
        setAddSubmoduleModalOpen(false);
        setRemotesModal(null);
        setRebaseModalOnto(null);
        setBlameTarget(null);
        setFileHistoryTarget(null);
        setStashPreviewTarget(null);
        if (!hasOpenModal && conflictMaximized()) {
          setConflictMaximized(false);
        }
      }
    });

    // Live Git command execution log stream
    void ipc
      .getGitCommandLogs()
      .then((initial) => setGitLogs(initial))
      .catch(() => {});
    await listen<GitLogEntry>("git-command-log", (ev) => {
      const entry = ev.payload;
      setGitLogs((prev) => [...prev.slice(-199), entry]);
      if (entry.exitCode !== 0 && !consoleOpen()) {
        setConsoleUnreadErrors((c) => c + 1);
      }
    });

    // Live file system watcher event
    await listen<RepoChangedEvent>("repo-changed", (ev) => {
      const cur = activeRepoPath();
      if (!cur || ev.payload.path !== cur) return;
      if (ev.payload.statusChanged) {
        void refreshStatusAndOp(cur);
      }
      if (ev.payload.refsChanged) {
        void refreshRefsAndStashes(cur);
        if (activeView() === "history") {
          void loadHistory(true);
        }
      }
      if (ev.payload.worktreesChanged) {
        void refreshWorktrees(cur);
      }
    });

    const curPath = activeRepoPath();
    if (curPath) {
      void ipc.watchRepo(curPath).catch(() => {});
      await refreshAllActiveRepo();
    }
  } catch (err) {
    handleError(err);
  }
}

function resetRepoScopedState() {
  const scope = historyScope();
  if (scope !== "all" && scope !== "head") {
    setHistoryScope("all");
  }
  setHistorySearch("");
  setHistoryAuthor("");
  setHistoryFileFilter("");
  setHistoryRows([]);
  setHistoryHasMore(false);
  setReflogEntries([]);
  setActiveConflictFile(null);
  setRebaseModalOnto(null);
  setBlameTarget(null);
  setFileHistoryTarget(null);
  setStashPreviewTarget(null);
  setRemotesModal(null);
}

export async function openPathAsTab(path: string, isWorktree = false) {
  try {
    const entry = await ipc.openRepository(path);
    const cfg = await ipc.getWorkspaceConfig();
    setRepos(cfg.repos);

    const prevActive = activeTabId();
    const existing = tabs().find((tab) => tab.path === entry.path);
    let nextTabs = tabs();
    let nextActive: string;
    if (existing) {
      nextActive = existing.id;
    } else {
      const label = entry.path.split(/[\\/]/).filter(Boolean).pop() || entry.name;
      const newTab: TabEntry = {
        id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        path: entry.path,
        label,
        isWorktree: isWorktree || entry.path !== entry.commonDir.replace(/[\\/]\.git$/, ""),
      };
      nextTabs = [...tabs(), newTab];
      nextActive = newTab.id;
    }
    batch(() => {
      setTabs(nextTabs);
      if (nextActive !== prevActive) {
        resetRepoScopedState();
      }
      setActiveTabId(nextActive);
    });
    await ipc.saveTabs(nextTabs, nextActive);
    await ipc.watchRepo(entry.path);
    await refreshAllActiveRepo();
  } catch (err) {
    handleError(err);
  }
}

export async function switchTab(tabId: string) {
  if (tabId === activeTabId()) return;
  const target = tabs().find((x) => x.id === tabId);
  if (!target) return;
  batch(() => {
    resetRepoScopedState();
    setActiveTabId(tabId);
  });
  await ipc.saveTabs(tabs(), tabId);
  void ipc.watchRepo(target.path).catch(() => {});
  await refreshAllActiveRepo();
}

export async function closeTab(tabId: string) {
  const prevId = activeTabId();
  const remaining = tabs().filter((x) => x.id !== tabId);
  let nextId = prevId;
  if (nextId === tabId) {
    nextId = remaining[0]?.id ?? null;
  }
  batch(() => {
    setTabs(remaining);
    if (nextId !== prevId) {
      resetRepoScopedState();
      setActiveTabId(nextId);
    }
  });
  await ipc.saveTabs(remaining, nextId);
  if (nextId && nextId !== prevId) {
    const nextTab = remaining.find((x) => x.id === nextId);
    if (nextTab) {
      void ipc.watchRepo(nextTab.path).catch(() => {});
    }
    await refreshAllActiveRepo();
  } else if (!nextId) {
    setRepoStatus(null);
    setRefs([]);
    setRemotes([]);
    setStashes([]);
    setWorktrees([]);
    setSubmodules([]);
    setHistoryRows([]);
  }
}

export async function removeRepository(path: string, displayName?: string) {
  try {
    await ipc.removeRepository(path);
    const prevId = activeTabId();
    const nextRepos = repos().filter((r) => r.path !== path);
    const nextTabs = tabs().filter((t) => t.path !== path);
    const nextActiveId =
      prevId && nextTabs.some((t) => t.id === prevId)
        ? prevId
        : nextTabs[0]?.id ?? null;

    batch(() => {
      setRepos(nextRepos);
      setTabs(nextTabs);
      if (nextActiveId !== prevId) {
        resetRepoScopedState();
        setActiveTabId(nextActiveId);
      }
    });

    if (nextActiveId && nextActiveId !== prevId) {
      const nextTab = nextTabs.find((x) => x.id === nextActiveId);
      if (nextTab) {
        void ipc.watchRepo(nextTab.path).catch(() => {});
      }
      await refreshAllActiveRepo();
    } else if (!nextActiveId) {
      setRepoStatus(null);
      setRefs([]);
      setRemotes([]);
      setStashes([]);
      setWorktrees([]);
      setSubmodules([]);
      setHistoryRows([]);
    }

    const label = displayName || path.split(/[\\/]/).filter(Boolean).pop() || path;
    notify("info", `${t("repoRemoved")}: ${label}`);
  } catch (err) {
    handleError(err);
  }
}

export async function confirmRemoveRepository(repo: { name: string; path: string }) {
  const ok = await confirmDialog({
    title: t("removeRepoConfirmTitle"),
    description: t("removeRepoConfirmDesc"),
    detail: `${repo.name} · ${repo.path}`,
    confirmLabel: t("removeRepo"),
    danger: true,
  });
  if (!ok) return;
  await removeRepository(repo.path, repo.name);
}

export async function refreshStatusAndOp(path?: string) {
  const p = path ?? activeRepoPath();
  if (!p) return;
  try {
    const [st, op] = await Promise.all([ipc.getStatus(p), ipc.getOperationState(p)]);
    if (activeRepoPath() !== p) return;
    setRepoStatus(st);
    setOpState(op);
    if (op.kind === "bisect") {
      void ipc
        .getBisectState(p)
        .then((bs) => {
          if (activeRepoPath() === p) setBisectState(bs);
        })
        .catch(() => {});
    } else if (bisectState().active) {
      setBisectState({
        active: false,
        startBranch: null,
        currentOid: null,
        currentShortOid: null,
        currentSummary: null,
        badOid: null,
        goodOids: [],
        skipOids: [],
        remainingCommits: null,
        remainingSteps: null,
        culpritOid: null,
        culpritSummary: null,
      });
    }
    if (st.conflicted.length > 0 && !activeConflictFile()) {
      setActiveConflictFile(st.conflicted[0].path);
    }
  } catch (err) {
    if (activeRepoPath() === p) {
      handleError(err);
    }
  }
}

export async function refreshRefsAndStashes(path?: string) {
  const p = path ?? activeRepoPath();
  if (!p) return;
  try {
    const [r, rem, st] = await Promise.all([
      ipc.listRefs(p),
      ipc.listRemotes(p),
      ipc.listStashes(p),
    ]);
    if (activeRepoPath() !== p) return;
    setRefs(r);
    setRemotes(rem);
    setStashes(st);
  } catch (err) {
    if (activeRepoPath() === p) {
      handleError(err);
    }
  }
}

export async function refreshWorktrees(path?: string) {
  const p = path ?? activeRepoPath();
  if (!p) return;
  try {
    const wts = await ipc.listWorktrees(p);
    if (activeRepoPath() !== p) return;
    setWorktrees(wts);
  } catch (err) {
    if (activeRepoPath() === p) {
      handleError(err);
    }
  }
}

export async function refreshSubmodules(path?: string) {
  const p = path ?? activeRepoPath();
  if (!p) return;
  try {
    const list = await ipc.listSubmodules(p);
    if (activeRepoPath() !== p) return;
    setSubmodules(list);
  } catch (err) {
    if (activeRepoPath() === p) {
      handleError(err);
    }
  }
}

let historyLoadSeq = 0;

export async function loadHistory(reset = true) {
  const p = activeRepoPath();
  if (!p) return;
  const seq = ++historyLoadSeq;
  setHistoryLoading(true);
  try {
    const skip = reset ? 0 : historyRows().length;
    const page = await ipc.getHistoryPage(p, {
      limit: 300,
      skip,
      scope: historyScope(),
      search: historySearch() || null,
      searchMode: historySearchMode(),
      author: historyAuthor() || null,
      filePath: historyFileFilter() || null,
    });
    if (seq !== historyLoadSeq || activeRepoPath() !== p) return;
    if (reset) {
      setHistoryRows(page.rows);
    } else {
      setHistoryRows((prev) => [...prev, ...page.rows]);
    }
    setHistoryHasMore(page.hasMore);
  } catch (err) {
    if (seq === historyLoadSeq && activeRepoPath() === p) {
      handleError(err);
    }
  } finally {
    if (seq === historyLoadSeq) {
      setHistoryLoading(false);
    }
  }
}

export async function loadReflog() {
  const p = activeRepoPath();
  if (!p) return;
  try {
    const list = await ipc.getReflog(p, null, 200);
    if (activeRepoPath() !== p) return;
    setReflogEntries(list);
  } catch (err) {
    if (activeRepoPath() === p) {
      handleError(err);
    }
  }
}

export async function refreshAllActiveRepo() {
  const p = activeRepoPath();
  if (!p) return;
  await Promise.all([
    refreshStatusAndOp(p),
    refreshRefsAndStashes(p),
    refreshWorktrees(p),
    refreshSubmodules(p),
    loadHistory(true),
  ]);
  if (activeView() === "reflog") {
    void loadReflog();
  }
}

export function attachSheen(el: HTMLElement | undefined) {
  if (!el) return;
  let raf = 0;
  el.addEventListener(
    "pointermove",
    (e) => {
      if (raf || document.documentElement.getAttribute("data-glass") !== "liquid") return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const rect = el.getBoundingClientRect();
        el.style.setProperty("--mx", `${e.clientX - rect.left}px`);
        el.style.setProperty("--my", `${e.clientY - rect.top}px`);
      });
    },
    { passive: true }
  );
}

export async function runWithProgress(label: string, fn: (jobId: string, pushLine: (l: string) => void) => Promise<void>) {
  const jobId = `job-${Date.now()}`;
  setBusyTask({ id: jobId, label, lines: [] });
  try {
    await fn(jobId, (line) => {
      setBusyTask((cur) =>
        cur && cur.id === jobId
          ? { ...cur, lines: [...cur.lines.slice(-30), line] }
          : cur
      );
    });
    notify("success", `${label} ✓`);
    await refreshAllActiveRepo();
  } catch (err) {
    handleError(err);
  } finally {
    setBusyTask(null);
  }
}

export async function runRemoteWithAuth(
  label: string,
  targetHint: string | undefined,
  fn: (
    jobId: string,
    pushLine: (l: string) => void,
    auth: GitAuthInput | null
  ) => Promise<void>,
  initialAuth: GitAuthInput | null = null
) {
  let currentAuth: GitAuthInput | null = initialAuth;

  for (let attempt = 0; attempt < 3; attempt++) {
    const jobId = `job-${Date.now()}-${attempt}`;
    setBusyTask({ id: jobId, label, lines: [] });
    try {
      await fn(
        jobId,
        (line) => {
          setBusyTask((cur) =>
            cur && cur.id === jobId
              ? { ...cur, lines: [...cur.lines.slice(-30), line] }
              : cur
          );
        },
        currentAuth
      );
      setBusyTask(null);
      notify("success", `${label} ✓`);
      await refreshAllActiveRepo();
      return;
    } catch (err) {
      setBusyTask(null);
      const parsed = parseErr(err);
      if (parsed.auth_kind && attempt < 2) {
        const nextAuth = await promptGitAuth({
          target: targetHint,
          authKind: parsed.auth_kind,
          errorMessage: parsed.message,
          initialAuth: currentAuth,
        });
        if (!nextAuth) {
          return;
        }
        currentAuth = nextAuth;
        continue;
      }
      handleError(err);
      return;
    }
  }
}

function getRemoteHint(remoteName?: string | null): string | undefined {
  const list = remotes();
  if (remoteName) {
    const matched = list.find((r) => r.name === remoteName);
    if (matched) return matched.fetchUrl || matched.pushUrl || undefined;
  }
  return list.find((r) => r.name === "origin")?.fetchUrl ?? list[0]?.fetchUrl;
}

export async function fetchActiveRepo(remoteName: string | null = null) {
  const p = activeRepoPath();
  if (!p || busyTask()) return;
  const label = remoteName ? `${t("fetch")} ${remoteName}` : t("fetch");
  await runRemoteWithAuth(label, getRemoteHint(remoteName), (jobId, push, auth) =>
    ipc.fetchRemote(jobId, p, remoteName, prefs().fetchPrune, push, auth)
  );
}

export async function pullActiveRepo() {
  const p = activeRepoPath();
  if (!p || busyTask()) return;
  await runRemoteWithAuth(t("pull"), getRemoteHint(), (jobId, push, auth) =>
    ipc.pullBranch(jobId, p, "ff-only", push, auth).catch((err) => {
      if (err && typeof err === "object" && "auth_kind" in err && err.auth_kind) {
        throw err;
      }
      return ipc.pullBranch(jobId, p, "merge", push, auth);
    })
  );
}

export async function pushActiveRepo() {
  const p = activeRepoPath();
  if (!p || busyTask()) return;
  const st = repoStatus();
  await runRemoteWithAuth(t("push"), getRemoteHint(), (jobId, push, auth) =>
    ipc.pushBranch(jobId, p, null, null, false, !st?.upstream, false, push, auth)
  );
}

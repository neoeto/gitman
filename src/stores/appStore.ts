import { batch, createSignal } from "solid-js";
import { listen } from "@tauri-apps/api/event";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import { tr, type I18nKey } from "@/lib/i18n";
import { promptGitAuth } from "@/stores/authStore";
import { confirmDialog } from "@/stores/dialogStore";
import type {
  AppErrorPayload,
  BisectState,
  CompareMode,
  GitAuthInput,
  GitEnvInfo,
  GitLogEntry,
  GraphRow,
  HistorySearchMode,
  ImportedBackgroundImage,
  ImportRepoItem,
  MainView,
  OperationState,
  Preferences,
  RefItem,
  ReflogEntry,
  RemoteInfo,
  RepoChangedEvent,
  RepoEntry,
  RepoGroup,
  RepoGroupColor,
  RepoOrderUpdate,
  RepoSortMode,
  RepoStatus,
  RepoSummary,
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
  repoSort: "manual",
};

export const [gitEnv, setGitEnv] = createSignal<GitEnvInfo | null>(null);
export const [gitEnvChecked, setGitEnvChecked] = createSignal(false);
export const [workspaceReady, setWorkspaceReady] = createSignal(false);
export const [groups, setGroups] = createSignal<RepoGroup[]>([]);
export const [repos, setRepos] = createSignal<RepoEntry[]>([]);
export const [repoSummaries, setRepoSummaries] = createSignal<Record<string, RepoSummary>>({});
export const [repoSummariesLoading, setRepoSummariesLoading] = createSignal(false);
export const [tabs, setTabs] = createSignal<TabEntry[]>([]);
export const [activeTabId, setActiveTabId] = createSignal<string | null>(null);
export const [prefs, setPrefs] = createSignal<Preferences>(defaultPrefs);
export const [customBgImage, setCustomBgImage] = createSignal<ImportedBackgroundImage | null>(null);
export const [activeView, setActiveView] = createSignal<MainView>("changes");

// Active repository data
export const [repoStatus, setRepoStatus] = createSignal<RepoStatus | null>(null);
export const [worktreeChangeSeq, setWorktreeChangeSeq] = createSignal(0);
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
export const [scanModalOpen, setScanModalOpen] = createSignal(false);
export const [scanModalDefaultGroupId, setScanModalDefaultGroupId] = createSignal<string | null>(null);

export function openScanModal(defaultGroupId: string | null = null) {
  setScanModalDefaultGroupId(defaultGroupId);
  setScanModalOpen(true);
}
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
  mode?: CompareMode;
  initialTab?: "files" | "commits";
  maximize?: boolean;
}
export const [compareRequest, setCompareRequest] = createSignal<CompareRequest | null>(null);
export const [activeConflictFile, setActiveConflictFile] = createSignal<string | null>(null);
export const [pendingChangesFile, setPendingChangesFile] = createSignal<string | null>(null);

export function openFileInChanges(filePath: string) {
  setPendingChangesFile(filePath);
  setActiveView("changes");
}
export const [sidebarCollapsed, setSidebarCollapsed] = createSignal(false);
export const [conflictMaximized, setConflictMaximized] = createSignal(false);
export const [diffMaximized, setDiffMaximized] = createSignal(false);
export const [consoleOpen, setConsoleOpen] = createSignal(false);
export const [terminalOpen, setTerminalOpen] = createSignal(false);
export const [terminalMaximized, setTerminalMaximized] = createSignal(false);
export const [gitLogs, setGitLogs] = createSignal<GitLogEntry[]>([]);
export const [consoleUnreadErrors, setConsoleUnreadErrors] = createSignal(0);

export function toggleGitConsole() {
  const next = !consoleOpen();
  setConsoleOpen(next);
  if (next) {
    setConsoleUnreadErrors(0);
    setTerminalOpen(false);
    setTerminalMaximized(false);
  }
}

export function toggleTerminal() {
  const next = !terminalOpen();
  setTerminalOpen(next);
  if (next) {
    setConsoleOpen(false);
  } else {
    setTerminalMaximized(false);
  }
}

export async function clearGitLogs() {
  await ipc.clearGitCommandLogs().catch(() => {});
  setGitLogs([]);
  setConsoleUnreadErrors(0);
}

let compareReqSeq = 1;
export function openCommitCompare(
  baseRev?: string,
  targetRev?: string,
  mode?: CompareMode,
  options?: { initialTab?: "files" | "commits"; maximize?: boolean }
) {
  setCompareRequest({
    seq: compareReqSeq++,
    baseRev,
    targetRev,
    mode,
    initialTab: options?.initialTab,
    maximize: options?.maximize,
  });
  setActiveView("history");
}

export function resolveRemoteRefForLocal(
  localBranch?: string | null,
  explicitUpstream?: string | null
): string | null {
  const allRefs = refs();
  const remoteRefs = allRefs.filter((r) => r.kind === "remote");
  if (explicitUpstream && explicitUpstream.trim()) {
    return explicitUpstream.trim();
  }
  const branch = localBranch?.trim() || repoStatus()?.branch || null;
  if (branch) {
    const localRef = allRefs.find((r) => r.kind === "local" && r.name === branch);
    if (localRef?.upstream) return localRef.upstream;
    if (branch === repoStatus()?.branch && repoStatus()?.upstream) {
      return repoStatus()!.upstream;
    }
    const originExact = remoteRefs.find((r) => r.name === `origin/${branch}`);
    if (originExact) return originExact.name;
    const anyRemoteExact = remoteRefs.find((r) => {
      const slash = r.name.indexOf("/");
      return slash !== -1 && r.name.slice(slash + 1) === branch;
    });
    if (anyRemoteExact) return anyRemoteExact.name;
  }
  return null;
}

export function resolveFallbackRemoteRef(): string | null {
  const remoteRefs = refs().filter((r) => r.kind === "remote");
  if (remoteRefs.length === 0) return null;
  return (
    remoteRefs.find((r) => r.name === "origin/main")?.name ??
    remoteRefs.find((r) => r.name === "origin/master")?.name ??
    remoteRefs[0].name
  );
}

export function openCompareWithRemote(
  localBranch?: string | null,
  explicitUpstream?: string | null,
  options?: { initialTab?: "files" | "commits"; maximize?: boolean }
) {
  const st = repoStatus();
  const target = localBranch?.trim() || st?.branch || "HEAD";
  const matchedRemote = resolveRemoteRefForLocal(target, explicitUpstream);
  const base = matchedRemote ?? resolveFallbackRemoteRef();

  if (!base) {
    notify("info", t("compareNoRemoteBranch"));
    openCommitCompare(undefined, target);
    return;
  }

  // Pick smart diff mode: if target has 0 local commits ahead and only behind commits,
  // two-dot shows incoming file diffs directly (three-dot would be empty).
  const localRef = refs().find((r) => r.kind === "local" && r.name === target);
  const ahead = localRef ? localRef.ahead : target === st?.branch ? st?.ahead ?? 0 : 0;
  const behind = localRef ? localRef.behind : target === st?.branch ? st?.behind ?? 0 : 0;
  const isTrackingMatch = matchedRemote !== null && base === matchedRemote;
  const mode: CompareMode =
    isTrackingMatch && ahead === 0 && behind > 0 ? "two-dot" : "three-dot";

  openCommitCompare(base, target, mode, options);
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

export function t(key: I18nKey, params?: Record<string, string | number>): string {
  return tr(prefs().lang, key, params);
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
      t("branchInUseWarning", { branch: branchName }),
      t("jumpToWorktree"),
      () => {
        void openPathAsTab(targetPath, true);
      }
    );
    return;
  }
  if (parsed.kind === "cancelled") {
    notify("info", t("operationCancelled"));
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
    // Start Git environment probing in parallel, without blocking initial workspace
    // rendering on local binary discovery (which can be slower on Windows).
    const gitEnvPromise = ipc
      .getGitEnv()
      .then((env) => {
        batch(() => {
          setGitEnv(env);
          setGitEnvChecked(true);
        });
      })
      .catch(() => {
        setGitEnvChecked(true);
      });

    const cfg = await ipc.getWorkspaceConfig();
    const loadedPrefs = { ...defaultPrefs, ...(cfg.preferences || {}) };
    applyDomAppearance(loadedPrefs);
    batch(() => {
      setGroups(cfg.groups || []);
      setRepos(cfg.repos || []);
      setTabs(cfg.tabs || []);
      setActiveTabId(cfg.activeTabId || null);
      setPrefs(loadedPrefs);
      setWorkspaceReady(true);
    });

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

    let lastFocusSummaryRefresh = 0;
    window.addEventListener("blur", () => document.body.classList.add("window-inactive"));
    window.addEventListener("focus", () => {
      document.body.classList.remove("window-inactive");
      const now = Date.now();
      if (now - lastFocusSummaryRefresh > 15_000 && repos().length > 0) {
        lastFocusSummaryRefresh = now;
        void refreshRepoSummaries();
      }
    });

    // Keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      const hasOpenModal =
        paletteOpen() ||
        settingsOpen() ||
        cloneModalOpen() ||
        scanModalOpen() ||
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
          !!targetEl.closest(".cm-editor") ||
          !!targetEl.closest(".xterm"));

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
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === "`") {
        e.preventDefault();
        toggleTerminal();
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
        setScanModalOpen(false);
        setAddWtModalOpen(false);
        setAddSubmoduleModalOpen(false);
        setRemotesModal(null);
        setRebaseModalOnto(null);
        setBlameTarget(null);
        setFileHistoryTarget(null);
        setStashPreviewTarget(null);
        if (!hasOpenModal && isEditableTarget && targetEl?.closest(".xterm")) {
          return;
        }
        if (!hasOpenModal && conflictMaximized()) {
          e.preventDefault();
          setConflictMaximized(false);
        } else if (!hasOpenModal && diffMaximized()) {
          e.preventDefault();
          setDiffMaximized(false);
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
        setWorktreeChangeSeq((n) => n + 1);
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

    await gitEnvPromise;

    const curPath = activeRepoPath();
    if (curPath) {
      void ipc.watchRepo(curPath).catch(() => {});
      await refreshAllActiveRepo();
    }
    if (repos().length > 0) {
      void refreshRepoSummaries();
    }
  } catch (err) {
    setWorkspaceReady(true);
    setGitEnvChecked(true);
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
  setPendingChangesFile(null);
  setRebaseModalOnto(null);
  setBlameTarget(null);
  setFileHistoryTarget(null);
  setStashPreviewTarget(null);
  setRemotesModal(null);
}

export async function openPathAsTab(
  path: string,
  isWorktree = false,
  groupId?: string | null
) {
  try {
    const entry = await ipc.openRepository(path, groupId);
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
    lastStatusRepoPath = null;
    lastStatusJson = null;
    lastOpJson = null;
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
      lastStatusRepoPath = null;
      lastStatusJson = null;
      lastOpJson = null;
      setRepoStatus(null);
      setRefs([]);
      setRemotes([]);
      setStashes([]);
      setWorktrees([]);
      setSubmodules([]);
      setHistoryRows([]);
    }

    const label = displayName || path.split(/[\\/]/).filter(Boolean).pop() || path;
    setRepoSummaries((prev) => {
      if (!(path in prev)) return prev;
      const next = { ...prev };
      delete next[path];
      return next;
    });
    notify("info", `${t("repoRemoved")}: ${label}`);
  } catch (err) {
    handleError(err);
  }
}

export async function refreshRepoSummaries(paths?: string[]) {
  const targetPaths = paths ?? repos().map((r) => r.path);
  if (targetPaths.length === 0) return;
  if (!paths && repoSummariesLoading()) return;
  if (!paths) setRepoSummariesLoading(true);
  try {
    const list = await ipc.getReposSummary(paths ?? null);
    setRepoSummaries((prev) => {
      const next = { ...prev };
      for (const item of list) {
        next[item.path] = item;
      }
      return next;
    });
  } catch {
    // Background status probing is best-effort and stays silent on failure
  } finally {
    if (!paths) setRepoSummariesLoading(false);
  }
}

export function syncRepoSummaryFromStatus(path: string, st: RepoStatus) {
  const dirtyPaths = new Set<string>();
  for (const e of st.staged) dirtyPaths.add(e.path);
  for (const e of st.unstaged) dirtyPaths.add(e.path);
  for (const e of st.untracked) dirtyPaths.add(e.path);
  setRepoSummaries((prev) => ({
    ...prev,
    [path]: {
      path,
      exists: true,
      validRepo: true,
      branch: st.branch,
      detached: st.detached,
      headShort: st.headOid ? st.headOid.slice(0, 7) : null,
      dirtyCount: dirtyPaths.size,
      conflictCount: st.conflicted.length,
      ahead: st.ahead,
      behind: st.behind,
    },
  }));
}

export async function setRepoSortMode(mode: RepoSortMode) {
  await updatePrefs({ repoSort: mode });
}

export async function createRepoGroup(
  name: string,
  color: RepoGroupColor | null = "sky"
): Promise<RepoGroup | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const newGroup: RepoGroup = {
    id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    collapsed: false,
    color,
  };
  const next = [...groups(), newGroup];
  setGroups(next);
  try {
    await ipc.saveGroups(next);
    return newGroup;
  } catch (err) {
    handleError(err);
    return null;
  }
}

export async function renameRepoGroup(groupId: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  const next = groups().map((g) => (g.id === groupId ? { ...g, name: trimmed } : g));
  setGroups(next);
  try {
    await ipc.saveGroups(next);
  } catch (err) {
    handleError(err);
  }
}

export async function setRepoGroupColor(groupId: string, color: RepoGroupColor | null) {
  const next = groups().map((g) => (g.id === groupId ? { ...g, color } : g));
  setGroups(next);
  try {
    await ipc.saveGroups(next);
  } catch (err) {
    handleError(err);
  }
}

export async function toggleRepoGroupCollapsed(groupId: string) {
  const next = groups().map((g) =>
    g.id === groupId ? { ...g, collapsed: !g.collapsed } : g
  );
  setGroups(next);
  try {
    await ipc.saveGroups(next);
  } catch (err) {
    handleError(err);
  }
}

export async function setAllRepoGroupsCollapsed(collapsed: boolean) {
  const next = groups().map((g) => ({ ...g, collapsed }));
  setGroups(next);
  try {
    await ipc.saveGroups(next);
  } catch (err) {
    handleError(err);
  }
}

export async function reorderRepoGroups(nextGroups: RepoGroup[]) {
  setGroups(nextGroups);
  try {
    await ipc.saveGroups(nextGroups);
  } catch (err) {
    handleError(err);
  }
}

export async function deleteRepoGroup(groupId: string) {
  const target = groups().find((g) => g.id === groupId);
  if (!target) return;
  const count = repos().filter((r) => r.groupId === groupId).length;
  const ok = await confirmDialog({
    title: t("deleteGroupConfirmTitle"),
    description: t("deleteGroupConfirmDesc"),
    detail: count > 0 ? `${target.name} (${count})` : target.name,
    confirmLabel: t("deleteGroup"),
    danger: true,
  });
  if (!ok) return;
  const nextGroups = groups().filter((g) => g.id !== groupId);
  const nextRepos = repos().map((r) =>
    r.groupId === groupId ? { ...r, groupId: null } : r
  );
  batch(() => {
    setGroups(nextGroups);
    setRepos(nextRepos);
  });
  try {
    await ipc.saveGroups(nextGroups);
    notify("info", `${t("groupDeleted")}: ${target.name}`);
  } catch (err) {
    handleError(err);
  }
}

export async function toggleRepoFavorite(path: string) {
  const target = repos().find((r) => r.path === path);
  if (!target) return;
  const nextFav = !target.favorite;
  setRepos((prev) =>
    prev.map((r) => (r.path === path ? { ...r, favorite: nextFav } : r))
  );
  try {
    await ipc.setRepoFavorite(path, nextFav);
  } catch (err) {
    setRepos((prev) =>
      prev.map((r) => (r.path === path ? { ...r, favorite: !nextFav } : r))
    );
    handleError(err);
  }
}

export async function moveRepoToGroup(path: string, groupId: string | null) {
  const prevRepos = repos();
  setRepos((prev) =>
    prev.map((r) => (r.path === path ? { ...r, groupId } : r))
  );
  try {
    await ipc.moveRepoToGroup(path, groupId);
  } catch (err) {
    setRepos(prevRepos);
    handleError(err);
  }
}

export async function reorderRepos(
  items: RepoOrderUpdate[],
  autoSwitchToManual = true
) {
  const prevRepos = repos();
  // Optimistic local reorder
  const byPath = new Map(prevRepos.map((r) => [r.path, r]));
  const optimistic: RepoEntry[] = [];
  for (const it of items) {
    const found = byPath.get(it.path);
    if (found) {
      optimistic.push({ ...found, groupId: it.groupId });
      byPath.delete(it.path);
    }
  }
  for (const leftover of byPath.values()) {
    optimistic.push(leftover);
  }
  setRepos(optimistic);

  try {
    const saved = await ipc.reorderRepositories(items);
    setRepos(saved);
    if (autoSwitchToManual && prefs().repoSort !== "manual") {
      await updatePrefs({ repoSort: "manual" });
      notify("info", t("switchedToManualSort"));
    }
  } catch (err) {
    setRepos(prevRepos);
    handleError(err);
  }
}

export async function relocateRepository(oldPath: string) {
  const selected = await openFileDialog({ directory: true, multiple: false });
  if (typeof selected !== "string") return;
  try {
    const updated = await ipc.relocateRepository(oldPath, selected);
    const cfg = await ipc.getWorkspaceConfig();
    batch(() => {
      setRepos(cfg.repos);
      setTabs(cfg.tabs);
      setActiveTabId(cfg.activeTabId);
      setRepoSummaries((prev) => {
        const next = { ...prev };
        delete next[oldPath];
        return next;
      });
    });
    notify("success", `${t("repoRelocated")}: ${updated.name}`);
    void refreshRepoSummaries([updated.path]);
    if (activeRepoPath() === updated.path) {
      await refreshAllActiveRepo();
    }
  } catch (err) {
    handleError(err);
  }
}

export async function importScannedRepositories(
  items: ImportRepoItem[],
  newGroups?: RepoGroup[]
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    const beforeCount = repos().length;
    const cfg = await ipc.importRepositories(items, newGroups ?? null);
    batch(() => {
      setGroups(cfg.groups);
      setRepos(cfg.repos);
    });
    const addedCount = Math.max(0, cfg.repos.length - beforeCount);
    const importedPaths = items.map((i) => i.path);
    void refreshRepoSummaries(importedPaths);
    return addedCount;
  } catch (err) {
    handleError(err);
    return 0;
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

let statusRefreshInFlight: Promise<void> | null = null;
let statusRefreshInFlightPath: string | null = null;
let statusRefreshPendingPath: string | null = null;
let lastStatusRepoPath: string | null = null;
let lastStatusJson: string | null = null;
let lastOpJson: string | null = null;

export async function refreshStatusAndOp(path?: string) {
  const p = path ?? activeRepoPath();
  if (!p) return;

  if (statusRefreshInFlight) {
    if (statusRefreshInFlightPath === p) {
      statusRefreshPendingPath = p;
      return statusRefreshInFlight;
    }
    statusRefreshPendingPath = p;
    await statusRefreshInFlight;
    return;
  }

  const run = async (targetPath: string) => {
    try {
      const [st, op] = await Promise.all([
        ipc.getStatus(targetPath),
        ipc.getOperationState(targetPath),
      ]);
      if (activeRepoPath() !== targetPath) return;

      const nextStatusJson = JSON.stringify(st);
      if (lastStatusRepoPath !== targetPath || lastStatusJson !== nextStatusJson) {
        lastStatusRepoPath = targetPath;
        lastStatusJson = nextStatusJson;
        setRepoStatus(st);
        syncRepoSummaryFromStatus(targetPath, st);
      }

      const nextOpJson = JSON.stringify(op);
      if (lastOpJson !== nextOpJson) {
        lastOpJson = nextOpJson;
        setOpState(op);
      }

      if (op.kind === "bisect") {
        void ipc
          .getBisectState(targetPath)
          .then((bs) => {
            if (activeRepoPath() === targetPath) setBisectState(bs);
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
      if (activeRepoPath() === targetPath) {
        handleError(err);
      }
    }
  };

  statusRefreshInFlightPath = p;
  statusRefreshInFlight = (async () => {
    let currentTarget: string | null = p;
    while (currentTarget) {
      statusRefreshPendingPath = null;
      statusRefreshInFlightPath = currentTarget;
      await run(currentTarget);
      const pending = statusRefreshPendingPath;
      currentTarget = pending && activeRepoPath() === pending ? pending : null;
    }
  })().finally(() => {
    statusRefreshInFlight = null;
    statusRefreshInFlightPath = null;
    statusRefreshPendingPath = null;
  });

  return statusRefreshInFlight;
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
  setWorktreeChangeSeq((n) => n + 1);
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

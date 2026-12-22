import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Copy,
  EyeOff,
  FileSearch,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  History,
  List,
  Minus,
  Plus,
  Search,
  Undo2,
  X,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import {
  buildStatusFileTree,
  collectFolderKeys,
  type FileTreeFolder,
  type FileTreeNode,
} from "@/lib/fileTree";
import type { ParsedDiff, RecentCommitMessage, StatusEntry } from "@/lib/types";
import {
  activeRepoPath,
  activeView,
  attachSheen,
  diffMaximized,
  handleError,
  loadHistory,
  notify,
  pendingChangesFile,
  prefs,
  refreshAllActiveRepo,
  repoStatus,
  setActiveConflictFile,
  setActiveView,
  setBlameTarget,
  setDiffMaximized,
  setFileHistoryTarget,
  setPendingChangesFile,
  t,
} from "@/stores/appStore";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import {
  ContextMenu,
  type ContextMenuEntry,
  preventContextMenuSelection,
} from "@/components/common/ContextMenu";
import { confirmDialog, promptDialog } from "@/stores/dialogStore";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

export function ChangesView() {
  const [selected, setSelected] = createSignal<{ entry: StatusEntry; staged: boolean } | null>(null);
  const [diff, setDiff] = createSignal<ParsedDiff | null>(null);
  const [summary, setSummary] = createSignal("");
  const [body, setBody] = createSignal("");
  const [amend, setAmend] = createSignal(false);
  const [signOff, setSignOff] = createSignal(false);
  const [noVerify, setNoVerify] = createSignal(false);
  const [committing, setCommitting] = createSignal(false);
  const [commitTemplate, setCommitTemplate] = createSignal<string | null>(null);
  const [recentMessages, setRecentMessages] = createSignal<RecentCommitMessage[]>([]);
  const [recentMenuPos, setRecentMenuPos] = createSignal<{ left: number; bottom: number } | null>(
    null
  );
  const [fileFilter, setFileFilter] = createSignal("");
  const [collapsedFolders, setCollapsedFolders] = createSignal<Set<string>>(new Set());
  const [fileMenu, setFileMenu] = createSignal<{
    entry: StatusEntry;
    staged: boolean;
    x: number;
    y: number;
  } | null>(null);
  const [folderMenu, setFolderMenu] = createSignal<{
    folder: FileTreeFolder;
    section: "conflicted" | "staged" | "unstaged";
    x: number;
    y: number;
  } | null>(null);

  let containerRef: HTMLDivElement | undefined;
  let leftColRef: HTMLDivElement | undefined;
  let summaryInputRef: HTMLInputElement | undefined;
  let recentBtnRef: HTMLButtonElement | undefined;
  let recentPopoverRef: HTMLDivElement | undefined;
  let startLeftWidth = layout.changesLeftWidth;
  let startComposerHeight = layout.changesComposerHeight;

  const CONVENTIONAL_TYPES = [
    "feat",
    "fix",
    "refactor",
    "chore",
    "docs",
    "style",
    "test",
    "perf",
  ] as const;

  const clampLeftWidth = (next: number) => {
    const totalW = containerRef?.clientWidth ?? window.innerWidth;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.changesLeftWidth.max,
      Math.max(LAYOUT_LIMITS.changesLeftWidth.min, totalW - 320)
    );
    return Math.round(clampNumber(next, LAYOUT_LIMITS.changesLeftWidth.min, dynamicMax));
  };

  const clampComposerHeight = (next: number) => {
    const colH = leftColRef?.clientHeight ?? window.innerHeight;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.changesComposerHeight.max,
      Math.max(LAYOUT_LIMITS.changesComposerHeight.min, colH - 128)
    );
    return Math.round(
      clampNumber(next, LAYOUT_LIMITS.changesComposerHeight.min, dynamicMax)
    );
  };

  const loadDiff = async (entry: StatusEntry, staged: boolean) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const d = await ipc.getFileDiff(
        p,
        entry.path,
        staged,
        entry.untracked,
        prefs().ignoreWhitespace,
        3
      );
      setDiff(d);
    } catch (err) {
      handleError(err);
    }
  };

  createEffect(
    on(
      activeRepoPath,
      (p) => {
        setSelected(null);
        setDiff(null);
        setFileFilter("");
        setCollapsedFolders(new Set<string>());
        setFileMenu(null);
        setFolderMenu(null);
        setRecentMenuPos(null);
        setCommitTemplate(null);
        setRecentMessages([]);
        if (p) {
          void ipc
            .getCommitTemplate(p)
            .then((tmpl) => setCommitTemplate(tmpl))
            .catch(() => {});
        }
      }
    )
  );

  // Dismiss Recent Commit Messages popover on outside click / Escape
  createEffect(() => {
    if (!recentMenuPos()) return;
    const onPointerDown = (e: PointerEvent) => {
      if (recentPopoverRef?.contains(e.target as Node)) return;
      if (recentBtnRef?.contains(e.target as Node)) return;
      setRecentMenuPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setRecentMenuPos(null);
      }
    };
    const onDismiss = () => setRecentMenuPos(null);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onDismiss);
    onCleanup(() => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onDismiss);
    });
  });

  const activeConventionalType = () => {
    const m = summary().match(/^([a-z]+)(?:\([^)]*\))?!?:\s*/i);
    return m ? m[1].toLowerCase() : null;
  };

  const applyConventionalPrefix = (type: string) => {
    const cur = summary();
    const match = cur.match(/^([a-z]+)(\([^)]*\))?(!?):\s*(.*)$/i);
    if (match) {
      const scope = match[2] ?? "";
      const bang = match[3] ?? "";
      const rest = match[4] ?? "";
      if (match[1].toLowerCase() === type) {
        // Clicking the already-active prefix toggles it off cleanly
        setSummary(rest);
      } else {
        setSummary(`${type}${scope}${bang}: ${rest}`);
      }
    } else {
      setSummary(`${type}: ${cur}`);
    }
    requestAnimationFrame(() => {
      summaryInputRef?.focus();
      const len = summary().length;
      summaryInputRef?.setSelectionRange(len, len);
    });
  };

  const applyTemplateToComposer = () => {
    const tmpl = commitTemplate();
    if (!tmpl) return;
    const lines = tmpl.replace(/\r\n/g, "\n").split("\n");
    setSummary(lines[0] ?? "");
    setBody(lines.slice(1).join("\n").replace(/^\n+/, ""));
    notify("info", t("commitTemplateApplied"));
    requestAnimationFrame(() => summaryInputRef?.focus());
  };

  const toggleRecentPopover = async () => {
    if (recentMenuPos()) {
      setRecentMenuPos(null);
      return;
    }
    const p = activeRepoPath();
    if (!p) return;
    const rect = recentBtnRef?.getBoundingClientRect();
    if (rect) {
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 328));
      const bottom = Math.max(8, window.innerHeight - rect.top + 6);
      setRecentMenuPos({ left, bottom });
    }
    try {
      const list = await ipc.getRecentCommitMessages(p, 15);
      setRecentMessages(list);
    } catch (err) {
      handleError(err);
    }
  };

  createEffect(() => {
    const sel = selected();
    const _ws = prefs().ignoreWhitespace;
    if (sel) {
      void loadDiff(sel.entry, sel.staged);
    }
  });

  // Auto-select a target file when navigated from FilesView after saving edits
  createEffect(() => {
    const targetPath = pendingChangesFile();
    if (!targetPath || activeView() !== "changes") return;
    const st = repoStatus();
    if (!st) return;

    const unstagedMatch =
      st.unstaged.find((e) => e.path === targetPath) ??
      st.untracked.find((e) => e.path === targetPath);
    if (unstagedMatch) {
      setSelected({ entry: unstagedMatch, staged: false });
      setPendingChangesFile(null);
      return;
    }
    const stagedMatch = st.staged.find((e) => e.path === targetPath);
    if (stagedMatch) {
      setSelected({ entry: stagedMatch, staged: true });
      setPendingChangesFile(null);
      return;
    }
    const conflictMatch = st.conflicted.find((e) => e.path === targetPath);
    if (conflictMatch) {
      setActiveConflictFile(conflictMatch.path);
      setActiveView("conflict");
      setPendingChangesFile(null);
    }
  });

  const handleAmendToggle = async (checked: boolean) => {
    setAmend(checked);
    const p = activeRepoPath();
    if (checked && p && !summary().trim()) {
      try {
        const last = await ipc.getLastCommitMessage(p);
        const lines = last.split("\n");
        setSummary(lines[0] || "");
        setBody(lines.slice(1).join("\n").trim());
      } catch {
        // ignore
      }
    }
  };

  const handleCommit = async () => {
    const p = activeRepoPath();
    const sum = summary().trim();
    if (!p || !sum) return;
    setCommitting(true);
    try {
      const msg = body().trim() ? `${sum}\n\n${body().trim()}` : sum;
      await ipc.commitChanges(p, msg, amend(), signOff(), noVerify());
      setSummary("");
      setBody("");
      setAmend(false);
      notify("success", t("commit") + " ✓");
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setCommitting(false);
    }
  };

  const handleHunkAction = async (
    hunkIndex: number,
    lineIndices: number[],
    action: "stage" | "unstage" | "discard"
  ) => {
    const p = activeRepoPath();
    const sel = selected();
    if (!p || !sel) return;
    try {
      await ipc.applyHunkOrLines(p, sel.entry.path, sel.staged, hunkIndex, lineIndices, action);
      await refreshAllActiveRepo();
      await loadDiff(sel.entry, sel.staged);
    } catch (err) {
      handleError(err);
    }
  };

  const badgeColor = (code: string) => {
    switch (code) {
      case "A":
      case "?":
        return "var(--success)";
      case "D":
        return "var(--danger)";
      case "R":
        return "var(--purple)";
      case "U":
        return "var(--warning)";
      default:
        return "var(--accent)";
    }
  };

  const handleDiscardEntry = async (entry: StatusEntry) => {
    const rp = activeRepoPath();
    if (!rp) return;
    const ok = await confirmDialog({
      title: t("discardFileTitle"),
      description: entry.untracked ? t("discardUntrackedDesc") : t("discardFileDesc"),
      detail: entry.path,
      warning: t("discardFileWarning"),
      confirmLabel: t("discardConfirm"),
      danger: true,
    });
    if (!ok) return;
    await ipc
      .discardFiles(
        rp,
        entry.untracked ? [] : [entry.path],
        entry.untracked ? [entry.path] : []
      )
      .catch(handleError);
    await refreshAllActiveRepo();
  };

  const joinFullPath = (repoPath: string, relPath: string) => {
    const sep = repoPath.includes("\\") ? "\\" : "/";
    const base = repoPath.replace(/[\\/]+$/, "");
    const rel = relPath.replace(/^[/\\]+/, "").replace(/[\\/]/g, sep);
    return `${base}${sep}${rel}`;
  };

  const handleStashPaths = async (paths: string[], title: string, detail: string) => {
    const rp = activeRepoPath();
    if (!rp || paths.length === 0) return;
    const msg = await promptDialog({
      title,
      detail,
      label: t("stashMessagePromptLabel"),
      placeholder: t("stashMessagePromptPlaceholder"),
      allowEmpty: true,
      confirmLabel: t("saveStash"),
    });
    if (msg === null) return;
    try {
      await ipc.saveStash(rp, msg || null, true, false, paths);
      notify("success", t("stashSaved"));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const openFileHistory = (filePath: string) => {
    setFileHistoryTarget({ filePath });
  };

  const buildFileMenuItems = (): ContextMenuEntry[] => {
    const m = fileMenu();
    const rp = activeRepoPath();
    if (!m || !rp) return [];
    const { entry, staged } = m;
    const items: ContextMenuEntry[] = [];

    if (entry.conflicted) {
      items.push({
        kind: "item",
        label: t("resolveConflicts"),
        icon: <AlertTriangle size={13} style={{ color: "var(--danger)" }} />,
        accent: true,
        onSelect: () => {
          setActiveConflictFile(entry.path);
          setActiveView("conflict");
        },
      });
    } else if (staged) {
      items.push({
        kind: "item",
        label: t("unstageFile"),
        icon: <Minus size={13} style={{ color: "var(--accent)" }} />,
        accent: true,
        onSelect: async () => {
          await ipc.unstageFiles(rp, [entry.path]).catch(handleError);
          await refreshAllActiveRepo();
        },
      });
      items.push({
        kind: "item",
        label: t("stashThisFile"),
        icon: <Archive size={13} class="opacity-75" />,
        onSelect: () => void handleStashPaths([entry.path], t("stashThisFile"), entry.path),
      });
    } else {
      items.push(
        {
          kind: "item",
          label: t("stageFile"),
          icon: <Plus size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: async () => {
            await ipc.stageFiles(rp, [entry.path]).catch(handleError);
            await refreshAllActiveRepo();
          },
        },
        {
          kind: "item",
          label: t("stashThisFile"),
          icon: <Archive size={13} class="opacity-75" />,
          onSelect: () => void handleStashPaths([entry.path], t("stashThisFile"), entry.path),
        },
        {
          kind: "item",
          label: t("discard"),
          icon: <Undo2 size={13} />,
          danger: true,
          onSelect: () => void handleDiscardEntry(entry),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("addToGitignore"),
          icon: <EyeOff size={13} class="opacity-75" />,
          onSelect: async () => {
            try {
              const added = await ipc.addToGitignore(rp, entry.path);
              notify(
                added ? "success" : "info",
                added
                  ? `${t("addedToGitignore")}: ${entry.path}`
                  : `${t("alreadyInGitignore")}: ${entry.path}`
              );
              await refreshAllActiveRepo();
            } catch (err) {
              handleError(err);
            }
          },
        }
      );
    }

    if (!entry.untracked) {
      items.push(
        { kind: "separator" },
        {
          kind: "item",
          label: t("fileHistory"),
          icon: <History size={13} class="opacity-75" />,
          onSelect: () => openFileHistory(entry.path),
        },
        {
          kind: "item",
          label: t("blame"),
          icon: <FileSearch size={13} class="opacity-75" />,
          onSelect: () => setBlameTarget({ filePath: entry.path }),
        }
      );
    }

    items.push(
      { kind: "separator" },
      {
        kind: "item",
        label: t("revealInFinder"),
        icon: <FolderOpen size={13} class="opacity-75" />,
        onSelect: () => void ipc.revealInFileManager(rp, entry.path).catch(handleError),
      },
      {
        kind: "item",
        label: t("copyRelativePath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          void navigator.clipboard.writeText(entry.path);
          notify("info", `${t("copiedToClipboard")}: ${entry.path}`);
        },
      },
      {
        kind: "item",
        label: t("copyFullPath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          const full = joinFullPath(rp, entry.path);
          void navigator.clipboard.writeText(full);
          notify("info", `${t("copiedToClipboard")}: ${full}`);
        },
      }
    );

    return items;
  };

  const handleDiscardFolder = async (folder: FileTreeFolder) => {
    const rp = activeRepoPath();
    if (!rp || folder.entries.length === 0) return;
    const tracked = folder.entries.filter((e) => !e.untracked).map((e) => e.path);
    const untracked = folder.entries.filter((e) => e.untracked).map((e) => e.path);
    const ok = await confirmDialog({
      title: t("discardFolderTitle"),
      description: t("discardFolderDesc").replace("{count}", String(folder.entries.length)),
      detail: folder.key,
      warning:
        untracked.length > 0
          ? t("discardFolderUntrackedNote").replace("{count}", String(untracked.length))
          : t("discardFileWarning"),
      confirmLabel: t("discardConfirm"),
      danger: true,
    });
    if (!ok) return;
    await ipc.discardFiles(rp, tracked, untracked).catch(handleError);
    await refreshAllActiveRepo();
  };

  const handleStageFolder = async (folder: FileTreeFolder) => {
    const rp = activeRepoPath();
    if (!rp || folder.entries.length === 0) return;
    await ipc
      .stageFiles(
        rp,
        folder.entries.map((e) => e.path)
      )
      .catch(handleError);
    await refreshAllActiveRepo();
  };

  const handleUnstageFolder = async (folder: FileTreeFolder) => {
    const rp = activeRepoPath();
    if (!rp || folder.entries.length === 0) return;
    await ipc
      .unstageFiles(
        rp,
        folder.entries.map((e) => e.path)
      )
      .catch(handleError);
    await refreshAllActiveRepo();
  };

  const folderCollapseId = (section: string, key: string) => `${section}:${key}`;

  const isFolderCollapsed = (section: string, key: string) => {
    if (fileFilter().trim()) return false;
    return collapsedFolders().has(folderCollapseId(section, key));
  };

  const toggleFolderCollapsed = (section: string, key: string) => {
    const id = folderCollapseId(section, key);
    const next = new Set(collapsedFolders());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsedFolders(next);
  };

  const filterNeedle = () => fileFilter().trim().toLowerCase();
  const matchesFilter = (entry: StatusEntry) => {
    const q = filterNeedle();
    if (!q) return true;
    return entry.path.toLowerCase().includes(q);
  };

  const filteredConflicted = createMemo(() =>
    (repoStatus()?.conflicted ?? []).filter(matchesFilter)
  );
  const filteredStaged = createMemo(() => (repoStatus()?.staged ?? []).filter(matchesFilter));
  const filteredUnstaged = createMemo(() =>
    [...(repoStatus()?.unstaged ?? []), ...(repoStatus()?.untracked ?? [])].filter(matchesFilter)
  );

  const conflictedTree = createMemo(() => buildStatusFileTree(filteredConflicted()));
  const stagedTree = createMemo(() => buildStatusFileTree(filteredStaged()));
  const unstagedTree = createMemo(() => buildStatusFileTree(filteredUnstaged()));

  const allFolderIds = createMemo(() => [
    ...collectFolderKeys(conflictedTree()).map((k) => folderCollapseId("conflicted", k)),
    ...collectFolderKeys(stagedTree()).map((k) => folderCollapseId("staged", k)),
    ...collectFolderKeys(unstagedTree()).map((k) => folderCollapseId("unstaged", k)),
  ]);

  const anyFolderExpanded = () => {
    const ids = allFolderIds();
    if (ids.length === 0) return false;
    const collapsed = collapsedFolders();
    return ids.some((id) => !collapsed.has(id));
  };

  const toggleExpandCollapseAll = () => {
    const ids = allFolderIds();
    if (ids.length === 0) return;
    if (anyFolderExpanded()) {
      setCollapsedFolders(new Set(ids));
    } else {
      setCollapsedFolders(new Set<string>());
    }
  };

  const buildFolderMenuItems = (): ContextMenuEntry[] => {
    const m = folderMenu();
    const rp = activeRepoPath();
    if (!m || !rp) return [];
    const { folder, section } = m;
    const items: ContextMenuEntry[] = [];

    if (section === "staged") {
      items.push(
        {
          kind: "item",
          label: `${t("unstageFolder")} (${folder.entries.length})`,
          icon: <Minus size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: () => void handleUnstageFolder(folder),
        },
        {
          kind: "item",
          label: `${t("stashThisFolder")} (${folder.entries.length})`,
          icon: <Archive size={13} class="opacity-75" />,
          onSelect: () =>
            void handleStashPaths(
              folder.entries.map((e) => e.path),
              t("stashThisFolder"),
              folder.key
            ),
        }
      );
    } else if (section === "unstaged") {
      items.push(
        {
          kind: "item",
          label: `${t("stageFolder")} (${folder.entries.length})`,
          icon: <Plus size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: () => void handleStageFolder(folder),
        },
        {
          kind: "item",
          label: `${t("stashThisFolder")} (${folder.entries.length})`,
          icon: <Archive size={13} class="opacity-75" />,
          onSelect: () =>
            void handleStashPaths(
              folder.entries.map((e) => e.path),
              t("stashThisFolder"),
              folder.key
            ),
        },
        {
          kind: "item",
          label: `${t("discardFolder")} (${folder.entries.length})`,
          icon: <Undo2 size={13} />,
          danger: true,
          onSelect: () => void handleDiscardFolder(folder),
        }
      );
    }

    if (items.length > 0) {
      items.push({ kind: "separator" });
    }

    items.push(
      {
        kind: "item",
        label: t("revealInFinder"),
        icon: <FolderOpen size={13} class="opacity-75" />,
        onSelect: () => void ipc.revealInFileManager(rp, folder.key).catch(handleError),
      },
      {
        kind: "item",
        label: t("copyRelativePath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          void navigator.clipboard.writeText(folder.key);
          notify("info", `${t("copiedToClipboard")}: ${folder.key}`);
        },
      },
      {
        kind: "item",
        label: t("copyFullPath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          const full = joinFullPath(rp, folder.key);
          void navigator.clipboard.writeText(full);
          notify("info", `${t("copiedToClipboard")}: ${full}`);
        },
      }
    );

    return items;
  };

  const FileRow = (p: { entry: StatusEntry; staged: boolean; label?: string; depth?: number }) => {
    const isMenuTarget = () =>
      fileMenu()?.entry.path === p.entry.path && fileMenu()?.staged === p.staged;
    const indentPx = () => (p.depth ? p.depth * 14 + 8 : 8);
    return (
    <div
      class="group flex items-center gap-2 rounded-lg py-1 pr-2 text-[12px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
      style={{
        "padding-left": `${indentPx()}px`,
        background:
          selected()?.entry.path === p.entry.path && selected()?.staged === p.staged
            ? "var(--accent-soft)"
            : isMenuTarget()
            ? "var(--glass-pill-hover)"
            : undefined,
        "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
      }}
      onMouseDown={preventContextMenuSelection}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        setFolderMenu(null);
        setFileMenu({ entry: p.entry, staged: p.staged, x: e.clientX, y: e.clientY });
      }}
      onClick={() => {
        if (p.entry.conflicted) {
          setActiveConflictFile(p.entry.path);
          setActiveView("conflict");
          return;
        }
        setSelected({ entry: p.entry, staged: p.staged });
      }}
    >
      <span
        class="w-3.5 shrink-0 font-mono text-[10.5px] font-bold text-center"
        style={{ color: badgeColor(p.staged ? p.entry.indexStatus : p.entry.worktreeStatus) }}
      >
        {p.entry.conflicted ? "!" : p.staged ? p.entry.indexStatus : p.entry.worktreeStatus}
      </span>
      <span class="truncate flex-1" title={p.entry.path}>
        {p.label ?? p.entry.path}
      </span>
      <div class="hidden group-hover:flex items-center gap-0.5 shrink-0">
        <Show when={!p.staged && !p.entry.conflicted}>
          <button
            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            title={t("stageFile")}
            onClick={async (e) => {
              e.stopPropagation();
              const rp = activeRepoPath();
              if (!rp) return;
              await ipc.stageFiles(rp, [p.entry.path]).catch(handleError);
              await refreshAllActiveRepo();
            }}
          >
            <Plus size={12} />
          </button>
          <button
            class="rounded p-0.5 text-[var(--danger)] hover:bg-black/10 dark:hover:bg-white/10"
            title={t("discard")}
            onClick={(e) => {
              e.stopPropagation();
              void handleDiscardEntry(p.entry);
            }}
          >
            <Undo2 size={12} />
          </button>
        </Show>
        <Show when={p.staged}>
          <button
            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            title={t("unstageFile")}
            onClick={async (e) => {
              e.stopPropagation();
              const rp = activeRepoPath();
              if (!rp) return;
              await ipc.unstageFiles(rp, [p.entry.path]).catch(handleError);
              await refreshAllActiveRepo();
            }}
          >
            <Minus size={12} />
          </button>
        </Show>
      </div>
    </div>
    );
  };

  const TreeNodes = (p: {
    nodes: FileTreeNode[];
    section: "conflicted" | "staged" | "unstaged";
    staged: boolean;
    depth?: number;
  }) => {
    const depth = () => p.depth ?? 0;
    return (
      <For each={p.nodes}>
        {(node) => {
          if (node.kind === "file") {
            return (
              <FileRow
                entry={node.entry}
                staged={p.staged}
                label={node.name}
                depth={depth()}
              />
            );
          }
          const collapsed = () => isFolderCollapsed(p.section, node.key);
          const isMenuTarget = () =>
            folderMenu()?.folder.key === node.key && folderMenu()?.section === p.section;
          return (
            <div>
              <div
                class="group flex items-center gap-1.5 rounded-lg py-1 pr-2 text-[11.5px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                style={{
                  "padding-left": `${depth() * 14 + 6}px`,
                  background: isMenuTarget() ? "var(--glass-pill-hover)" : undefined,
                  "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
                }}
                title={node.key}
                onMouseDown={preventContextMenuSelection}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  window.getSelection()?.removeAllRanges();
                  setFileMenu(null);
                  setFolderMenu({
                    folder: node,
                    section: p.section,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                onClick={() => toggleFolderCollapsed(p.section, node.key)}
              >
                <ChevronRight
                  size={12}
                  class={`chevron-rot shrink-0 opacity-60 ${collapsed() ? "" : "open"}`}
                />
                <Show
                  when={collapsed()}
                  fallback={<FolderOpen size={12.5} class="shrink-0 opacity-70" style={{ color: "var(--accent)" }} />}
                >
                  <Folder size={12.5} class="shrink-0 opacity-70" style={{ color: "var(--accent)" }} />
                </Show>
                <span class="truncate flex-1 font-medium text-[var(--text-secondary)]">
                  {node.name}
                </span>
                <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)] group-hover:hidden">
                  {node.entries.length}
                </span>
                <div class="hidden group-hover:flex items-center gap-0.5 shrink-0">
                  <Show when={p.section === "unstaged"}>
                    <button
                      class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                      title={t("stageFolder")}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleStageFolder(node);
                      }}
                    >
                      <Plus size={12} />
                    </button>
                    <button
                      class="rounded p-0.5 text-[var(--danger)] hover:bg-black/10 dark:hover:bg-white/10"
                      title={t("discardFolder")}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDiscardFolder(node);
                      }}
                    >
                      <Undo2 size={12} />
                    </button>
                  </Show>
                  <Show when={p.section === "staged"}>
                    <button
                      class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                      title={t("unstageFolder")}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleUnstageFolder(node);
                      }}
                    >
                      <Minus size={12} />
                    </button>
                  </Show>
                </div>
              </div>
              <Show when={!collapsed()}>
                <TreeNodes
                  nodes={node.children}
                  section={p.section}
                  staged={p.staged}
                  depth={depth() + 1}
                />
              </Show>
            </div>
          );
        }}
      </For>
    );
  };

  const totalCount = () => {
    const s = repoStatus();
    if (!s) return 0;
    return s.staged.length + s.unstaged.length + s.untracked.length + s.conflicted.length;
  };

  return (
    <div ref={containerRef} class="flex h-full overflow-hidden">
      {/* Left: File lists + Commit composer */}
      <div
        ref={leftColRef}
        class="flex shrink-0 flex-col overflow-hidden"
        style={{
          width: `${layout.changesLeftWidth}px`,
          "max-width": "60%",
        }}
      >
        <div class="glass-content flex flex-1 min-h-[120px] flex-col overflow-hidden rounded-xl p-2">
          {/* Filter + Flat/Tree View Toolbar */}
          <Show when={totalCount() > 0}>
            <div class="mb-2 flex shrink-0 items-center gap-1">
              <div class="relative flex flex-1 min-w-0 items-center">
                <Search size={12} class="pointer-events-none absolute left-2 opacity-50" />
                <input
                  class={`glass-input w-full !py-0.5 !pl-6.5 text-[11.5px] ${
                    fileFilter() ? "!pr-6" : ""
                  }`}
                  placeholder={t("changesFilterPlaceholder")}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={fileFilter()}
                  onInput={(e) => setFileFilter(e.currentTarget.value)}
                />
                <Show when={fileFilter()}>
                  <button
                    type="button"
                    class="absolute right-1.5 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                    onClick={() => setFileFilter("")}
                  >
                    <X size={11} />
                  </button>
                </Show>
              </div>
              <div
                class="flex shrink-0 items-center rounded-lg p-0.5"
                style={{
                  background: "var(--glass-bg-subtle)",
                  border: "1px solid var(--divider)",
                }}
              >
                <button
                  type="button"
                  class="rounded p-1 transition-colors cursor-pointer"
                  style={
                    layout.changesViewMode === "flat"
                      ? { background: "var(--accent-soft)", color: "var(--accent)" }
                      : { color: "var(--text-muted)" }
                  }
                  title={t("changesFlatView")}
                  onClick={() => updateLayout("changesViewMode", "flat", true)}
                >
                  <List size={12} />
                </button>
                <button
                  type="button"
                  class="rounded p-1 transition-colors cursor-pointer"
                  style={
                    layout.changesViewMode === "tree"
                      ? { background: "var(--accent-soft)", color: "var(--accent)" }
                      : { color: "var(--text-muted)" }
                  }
                  title={t("changesTreeView")}
                  onClick={() => updateLayout("changesViewMode", "tree", true)}
                >
                  <FolderTree size={12} />
                </button>
              </div>
              <Show when={layout.changesViewMode === "tree" && allFolderIds().length > 0}>
                <button
                  type="button"
                  class="glass-btn !p-1 shrink-0"
                  title={anyFolderExpanded() ? t("collapseAllFolders") : t("expandAllFolders")}
                  onClick={toggleExpandCollapseAll}
                >
                  <Show when={anyFolderExpanded()} fallback={<ChevronsUpDown size={12} />}>
                    <ChevronsDownUp size={12} />
                  </Show>
                </button>
              </Show>
            </div>
          </Show>

          <div
            class="flex-1 overflow-y-auto space-y-3"
            onScroll={() => {
              if (fileMenu()) setFileMenu(null);
              if (folderMenu()) setFolderMenu(null);
            }}
          >
            <Show when={totalCount() === 0}>
              <div class="flex h-full flex-col items-center justify-center gap-2 text-center text-[12px] text-[var(--text-muted)]">
                <Check size={24} style={{ color: "var(--success)" }} />
                <span>{t("noChanges")}</span>
              </div>
            </Show>

            <Show
              when={
                totalCount() > 0 &&
                filterNeedle().length > 0 &&
                filteredConflicted().length === 0 &&
                filteredStaged().length === 0 &&
                filteredUnstaged().length === 0
              }
            >
              <div class="flex flex-col items-center justify-center gap-2 py-8 text-center text-[11.5px] text-[var(--text-muted)]">
                <Search size={18} class="opacity-40" />
                <span>{t("changesNoFilterMatch")}</span>
                <button
                  type="button"
                  class="glass-btn !py-0.5 !px-2.5 text-[11px]"
                  onClick={() => setFileFilter("")}
                >
                  {t("clearFilters")}
                </button>
              </div>
            </Show>

            {/* Conflicted */}
            <Show when={filteredConflicted().length > 0}>
              <div>
                <div class="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold" style={{ color: "var(--danger)" }}>
                  <span class="flex items-center gap-1">
                    <AlertTriangle size={12} />
                    {t("conflicted")} ({filteredConflicted().length}
                    <Show when={filterNeedle()}>/{repoStatus()?.conflicted.length}</Show>)
                  </span>
                </div>
                <Show
                  when={layout.changesViewMode === "tree"}
                  fallback={
                    <For each={filteredConflicted()}>
                      {(entry) => <FileRow entry={entry} staged={false} />}
                    </For>
                  }
                >
                  <TreeNodes nodes={conflictedTree()} section="conflicted" staged={false} />
                </Show>
              </div>
            </Show>

            {/* Staged */}
            <Show when={filteredStaged().length > 0}>
              <div>
                <div class="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                  <span>
                    {t("staged")} ({filteredStaged().length}
                    <Show when={filterNeedle()}>/{repoStatus()?.staged.length}</Show>)
                  </span>
                  <button
                    class="text-[10.5px] text-[var(--accent)] hover:underline cursor-pointer"
                    onClick={async () => {
                      const rp = activeRepoPath();
                      if (!rp) return;
                      if (filterNeedle()) {
                        await ipc
                          .unstageFiles(
                            rp,
                            filteredStaged().map((e) => e.path)
                          )
                          .catch(handleError);
                      } else {
                        await ipc.unstageAll(rp).catch(handleError);
                      }
                      await refreshAllActiveRepo();
                    }}
                  >
                    {t("unstageAll")}
                  </button>
                </div>
                <Show
                  when={layout.changesViewMode === "tree"}
                  fallback={
                    <For each={filteredStaged()}>
                      {(entry) => <FileRow entry={entry} staged={true} />}
                    </For>
                  }
                >
                  <TreeNodes nodes={stagedTree()} section="staged" staged={true} />
                </Show>
              </div>
            </Show>

            {/* Unstaged & Untracked */}
            <Show when={filteredUnstaged().length > 0}>
              <div>
                <div class="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                  <span>
                    {t("unstaged")} ({filteredUnstaged().length}
                    <Show when={filterNeedle()}>
                      /{(repoStatus()?.unstaged.length ?? 0) + (repoStatus()?.untracked.length ?? 0)}
                    </Show>
                    )
                  </span>
                  <button
                    class="text-[10.5px] text-[var(--accent)] hover:underline cursor-pointer"
                    onClick={async () => {
                      const rp = activeRepoPath();
                      if (!rp) return;
                      if (filterNeedle()) {
                        await ipc
                          .stageFiles(
                            rp,
                            filteredUnstaged().map((e) => e.path)
                          )
                          .catch(handleError);
                      } else {
                        await ipc.stageAll(rp).catch(handleError);
                      }
                      await refreshAllActiveRepo();
                    }}
                  >
                    {t("stageAll")}
                  </button>
                </div>
                <Show
                  when={layout.changesViewMode === "tree"}
                  fallback={
                    <For each={filteredUnstaged()}>
                      {(entry) => <FileRow entry={entry} staged={false} />}
                    </For>
                  }
                >
                  <TreeNodes nodes={unstagedTree()} section="unstaged" staged={false} />
                </Show>
              </div>
            </Show>
          </div>
        </div>

        <ResizeHandle
          orientation="horizontal"
          variant="gap"
          title={t("resizeHeightHint")}
          onDragStart={() => {
            startComposerHeight = layout.changesComposerHeight;
          }}
          onDrag={(dy) => {
            updateLayout("changesComposerHeight", clampComposerHeight(startComposerHeight - dy));
          }}
          onDragEnd={persistLayout}
          onStep={(step) => {
            updateLayout(
              "changesComposerHeight",
              clampComposerHeight(layout.changesComposerHeight - step),
              true
            );
          }}
          onReset={() => resetLayoutKey("changesComposerHeight")}
        />

        {/* Commit Composer */}
        <div
          class="glass-content flex shrink-0 flex-col gap-1.5 overflow-hidden rounded-xl p-2.5"
          style={{
            height: `${layout.changesComposerHeight}px`,
            "max-height": "68%",
          }}
        >
          {/* Commit Message Assistant Strip: Conventional Commits + Template + Recent */}
          <div class="flex shrink-0 items-center justify-between gap-1">
            <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto no-scrollbar">
              <For each={CONVENTIONAL_TYPES}>
                {(ctype) => {
                  const isActive = () => activeConventionalType() === ctype;
                  return (
                    <button
                      type="button"
                      class="shrink-0 rounded-md px-1.5 py-[1px] font-mono text-[10px] font-medium transition-colors cursor-pointer"
                      style={
                        isActive()
                          ? { background: "var(--accent)", color: "#fff" }
                          : {
                              background: "var(--glass-pill-bg)",
                              color: "var(--text-secondary)",
                            }
                      }
                      title={`${ctype}: `}
                      onClick={() => applyConventionalPrefix(ctype)}
                    >
                      {ctype}
                    </button>
                  );
                }}
              </For>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <Show when={commitTemplate()}>
                <button
                  type="button"
                  class="glass-btn !py-0.5 !px-1.5 text-[10.5px]"
                  style={{ color: "var(--purple)" }}
                  title={t("commitTemplateHint")}
                  onClick={applyTemplateToComposer}
                >
                  <FileText size={10.5} />
                  <span>{t("commitTemplateBtn")}</span>
                </button>
              </Show>
              <button
                ref={recentBtnRef}
                type="button"
                class={`glass-btn !py-0.5 !px-1.5 text-[10.5px] ${
                  recentMenuPos() ? "!border-[var(--accent)]" : ""
                }`}
                style={
                  recentMenuPos()
                    ? { background: "var(--accent-soft)", color: "var(--accent)" }
                    : undefined
                }
                title={t("recentCommitMessagesHint")}
                onClick={() => void toggleRecentPopover()}
              >
                <Clock size={10.5} />
                <span>{t("recentCommitMessages")}</span>
              </button>
            </div>
          </div>

          <div class="relative flex shrink-0 items-center">
            <input
              ref={summaryInputRef}
              class="glass-input w-full !pr-8 text-[12px]"
              placeholder={t("commitSummary")}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              autocorrect="off"
              value={summary()}
              onInput={(e) => setSummary(e.currentTarget.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void handleCommit();
              }}
            />
            <Show when={summary().length > 0}>
              <span
                class="pointer-events-none absolute right-2 font-mono text-[10px]"
                style={{
                  color:
                    summary().trim().length > 72 ? "var(--warning)" : "var(--text-muted)",
                }}
              >
                {summary().trim().length}
              </span>
            </Show>
          </div>
          <textarea
            class="glass-input w-full flex-1 min-h-[42px] resize-none text-[12px]"
            placeholder={t("commitBody")}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            autocorrect="off"
            value={body()}
            onInput={(e) => setBody(e.currentTarget.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void handleCommit();
            }}
          />
          <div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
            <label class="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={amend()}
                onChange={(e) => void handleAmendToggle(e.currentTarget.checked)}
              />
              {t("amend")}
            </label>
            <label class="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={signOff()}
                onChange={(e) => setSignOff(e.currentTarget.checked)}
              />
              {t("signOff")}
            </label>
            <label class="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={noVerify()}
                onChange={(e) => setNoVerify(e.currentTarget.checked)}
              />
              {t("noVerify")}
            </label>
          </div>
          <button
            class="glass-btn glass-btn-primary w-full shrink-0 py-1.5 font-medium"
            disabled={committing() || !summary().trim() || ((repoStatus()?.staged.length ?? 0) === 0 && !amend())}
            onClick={() => void handleCommit()}
            ref={attachSheen}
          >
            {amend() ? t("commitAmendBtn") : t("commit")}
          </button>
        </div>
      </div>

      <ResizeHandle
        orientation="vertical"
        variant="gap"
        title={t("resizeWidthHint")}
        onDragStart={() => {
          startLeftWidth = layout.changesLeftWidth;
        }}
        onDrag={(dx) => {
          updateLayout("changesLeftWidth", clampLeftWidth(startLeftWidth + dx));
        }}
        onDragEnd={persistLayout}
        onStep={(step) => {
          updateLayout("changesLeftWidth", clampLeftWidth(layout.changesLeftWidth + step), true);
        }}
        onReset={() => resetLayoutKey("changesLeftWidth")}
      />

      {/* Right: Hunk Diff */}
      <div class="min-w-0 flex-1">
        <HunkDiffViewer
          diff={diff()}
          contextSource={
            selected() && !selected()!.entry.untracked
              ? {
                  kind: selected()!.staged ? "stagedIndex" : "workingTree",
                  filePath: selected()!.entry.path,
                }
              : null
          }
          interactive={!!selected() && !selected()?.entry.untracked}
          staged={selected()?.staged}
          maximized={diffMaximized()}
          onToggleMaximize={() => setDiffMaximized((v) => !v)}
          onHunkAction={(h, l, act) => void handleHunkAction(h, l, act)}
        />
      </div>

      <ContextMenu
        open={fileMenu() !== null}
        x={fileMenu()?.x ?? 0}
        y={fileMenu()?.y ?? 0}
        header={
          fileMenu()
            ? {
                badge: fileMenu()!.entry.conflicted
                  ? "!"
                  : fileMenu()!.staged
                  ? fileMenu()!.entry.indexStatus
                  : fileMenu()!.entry.worktreeStatus,
                badgeColor: badgeColor(
                  fileMenu()!.staged
                    ? fileMenu()!.entry.indexStatus
                    : fileMenu()!.entry.worktreeStatus
                ),
                title: fileMenu()!.entry.path.split(/[\\/]/).pop() || fileMenu()!.entry.path,
              }
            : undefined
        }
        items={buildFileMenuItems()}
        onClose={() => setFileMenu(null)}
      />

      <ContextMenu
        open={folderMenu() !== null}
        x={folderMenu()?.x ?? 0}
        y={folderMenu()?.y ?? 0}
        header={
          folderMenu()
            ? {
                badge: `${folderMenu()!.folder.entries.length}`,
                title: folderMenu()!.folder.key,
              }
            : undefined
        }
        items={buildFolderMenuItems()}
        onClose={() => setFolderMenu(null)}
      />

      {/* Recent Commit Messages Popover */}
      <Show when={recentMenuPos()}>
        {(pos) => (
          <Portal>
            <div
              ref={recentPopoverRef}
              class="glass-context-menu glass-float flex max-h-72 w-80 flex-col rounded-xl p-1.5 select-none"
              style={{
                position: "fixed",
                left: `${pos().left}px`,
                bottom: `${pos().bottom}px`,
                "z-index": 70,
              }}
            >
              <div class="mb-1 flex items-center justify-between px-2 py-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                <span class="flex items-center gap-1.5">
                  <Clock size={12} style={{ color: "var(--accent)" }} />
                  {t("recentCommitMessages")}
                </span>
                <button
                  type="button"
                  class="rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                  onClick={() => setRecentMenuPos(null)}
                >
                  <X size={12} />
                </button>
              </div>
              <div class="glass-context-sep !mt-0" />
              <div class="flex-1 overflow-y-auto space-y-0.5">
                <Show
                  when={recentMessages().length > 0}
                  fallback={
                    <div class="py-6 text-center text-[11.5px] text-[var(--text-muted)]">
                      {t("recentCommitMessagesEmpty")}
                    </div>
                  }
                >
                  <For each={recentMessages()}>
                    {(item) => (
                      <button
                        type="button"
                        class="glass-context-item !items-start !flex-col !gap-0.5"
                        onClick={() => {
                          setSummary(item.summary);
                          setBody(item.body);
                          setRecentMenuPos(null);
                          requestAnimationFrame(() => summaryInputRef?.focus());
                        }}
                      >
                        <div class="flex w-full items-center gap-1.5">
                          <span class="shrink-0 font-mono text-[10px] text-[var(--accent)]">
                            {item.shortOid}
                          </span>
                          <span class="truncate text-[11.5px] font-medium">
                            {item.summary}
                          </span>
                        </div>
                        <Show when={item.body}>
                          <span class="w-full truncate pl-10 text-[10.5px] opacity-60">
                            {item.body.split("\n")[0]}
                          </span>
                        </Show>
                      </button>
                    )}
                  </For>
                </Show>
              </div>
            </div>
          </Portal>
        )}
      </Show>
    </div>
  );
}

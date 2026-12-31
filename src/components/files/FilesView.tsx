import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { createVirtualizer } from "@tanstack/solid-virtual";
import type { Language } from "@codemirror/language";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CaseSensitive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  Copy,
  Eye,
  FileCode2,
  FileDiff,
  FileSearch,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  GitBranch,
  GitCompareArrows,
  Globe,
  History,
  Info,
  Loader2,
  Pencil,
  Redo2,
  RefreshCw,
  Regex,
  RotateCcw,
  Save,
  Search,
  Undo2,
  WholeWord,
  WrapText,
  X,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import {
  buildPathTree,
  collectGenericFolderKeys,
  type GenericTreeFolder,
  type GenericTreeNode,
} from "@/lib/fileTree";
import { getCachedLanguage, loadLanguage } from "@/lib/langLoader";
import { highlightCodeLines } from "@/lib/syntaxHighlight";
import { searchLines } from "@/lib/textSearch";
import type {
  DiffContextSource,
  FileBranchCompareSource,
  FileBranchDiffResult,
  RepoFileEntry,
  WorkingFileContent,
} from "@/lib/types";
import {
  activeRepoPath,
  activeView,
  addSubmoduleModalOpen,
  addWtModalOpen,
  attachSheen,
  blameTarget,
  cloneModalOpen,
  diffMaximized,
  fileHistoryTarget,
  handleError,
  loadHistory,
  notify,
  openFileInChanges,
  paletteOpen,
  prefs,
  rebaseModalOnto,
  refs,
  refreshStatusAndOp,
  remotesModal,
  repoStatus,
  resolveRemoteRefForLocal,
  scanModalOpen,
  setActiveConflictFile,
  setActiveView,
  setBlameTarget,
  setDiffMaximized,
  setFileHistoryTarget,
  setHistoryFileFilter,
  settingsOpen,
  stashPreviewTarget,
  t,
  worktreeChangeSeq,
} from "@/stores/appStore";
import { activeDialog, confirmDialog } from "@/stores/dialogStore";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import { GlassSelect, type GlassSelectOption } from "@/components/common/GlassSelect";
import { HighlightedLine } from "@/components/common/HighlightedLine";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";
import {
  ContextMenu,
  type ContextMenuEntry,
  type ContextMenuHeader,
  preventContextMenuSelection,
} from "@/components/common/ContextMenu";
import {
  FileCodeEditor,
  type EditorCursorInfo,
  type EditorHistoryInfo,
  type FileCodeEditorHandle,
} from "@/components/files/FileCodeEditor";

type FlatTreeRow =
  | { kind: "folder"; depth: number; node: GenericTreeFolder<RepoFileEntry> }
  | { kind: "file"; depth: number; key: string; name: string; entry: RepoFileEntry };

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function areFileListsEqual(a: RepoFileEntry[], b: RepoFileEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].path !== b[i].path || a[i].size !== b[i].size || a[i].tracked !== b[i].tracked) {
      return false;
    }
  }
  return true;
}

function isSameFileContent(a: WorkingFileContent | null, b: WorkingFileContent): boolean {
  return (
    !!a &&
    a.path === b.path &&
    a.size === b.size &&
    a.lineCount === b.lineCount &&
    a.isBinary === b.isBinary &&
    a.truncated === b.truncated &&
    a.content === b.content
  );
}

function detectLineEnding(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

function restoreLineEndings(text: string, eol: "\r\n" | "\n"): string {
  return eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text;
}

const isMacPlatform =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
const MOD_KEY_LABEL = isMacPlatform ? "⌘" : "Ctrl+";

export function FilesView() {
  const [files, setFiles] = createSignal<RepoFileEntry[]>([]);
  const [loadingList, setLoadingList] = createSignal(false);
  const [filterText, setFilterText] = createSignal("");
  const [collapsedFolders, setCollapsedFolders] = createSignal<Set<string>>(new Set());

  const [selectedPath, setSelectedPath] = createSignal<string | null>(null);
  const [fileData, setFileData] = createSignal<WorkingFileContent | null>(null);
  const [loadingFile, setLoadingFile] = createSignal(false);
  const [syntaxLang, setSyntaxLang] = createSignal<Language | null>(null);

  // Lightweight inline editing state
  const [editing, setEditing] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [wordWrap, setWordWrap] = createSignal(false);
  const [lineEnding, setLineEnding] = createSignal<"\r\n" | "\n">("\n");
  const [baselineContent, setBaselineContent] = createSignal("");
  const [draftContent, setDraftContent] = createSignal("");
  const [cursorInfo, setCursorInfo] = createSignal<EditorCursorInfo>({
    line: 1,
    col: 1,
    lineCount: 1,
  });
  const [historyInfo, setHistoryInfo] = createSignal<EditorHistoryInfo>({
    canUndo: false,
    canRedo: false,
  });
  const [externalDiskChange, setExternalDiskChange] = createSignal<WorkingFileContent | null>(null);
  const [externalDeleted, setExternalDeleted] = createSignal(false);

  // Read-only viewer content search state
  const [viewerSearchOpen, setViewerSearchOpen] = createSignal(false);
  const [viewerSearchQuery, setViewerSearchQuery] = createSignal("");
  const [viewerSearchCaseSensitive, setViewerSearchCaseSensitive] = createSignal(false);
  const [viewerSearchWholeWord, setViewerSearchWholeWord] = createSignal(false);
  const [viewerSearchRegex, setViewerSearchRegex] = createSignal(false);
  const [activeMatchIdx, setActiveMatchIdx] = createSignal(0);

  // Inline branch diff compare state
  const [compareBranch, setCompareBranch] = createSignal<string | null>(null);
  const [lastCompareBranch, setLastCompareBranch] = createSignal<string | null>(null);
  const [compareSource, setCompareSource] = createSignal<FileBranchCompareSource>("workingTree");
  const [compareReversed, setCompareReversed] = createSignal(false);
  const [branchDiff, setBranchDiff] = createSignal<FileBranchDiffResult | null>(null);
  const [loadingBranchDiff, setLoadingBranchDiff] = createSignal(false);

  const [fileMenu, setFileMenu] = createSignal<{
    entry: RepoFileEntry;
    x: number;
    y: number;
  } | null>(null);

  let containerRef: HTMLDivElement | undefined;
  let treeScrollRef: HTMLDivElement | undefined;
  let viewerScrollRef: HTMLDivElement | undefined;
  let viewerSearchInputRef: HTMLInputElement | undefined;
  let editorHandle: FileCodeEditorHandle | undefined;
  let leftDragStartWidth = layout.filesLeftWidth;
  let listSeq = 0;
  let fileSeq = 0;
  let langSeq = 0;
  let branchDiffSeq = 0;
  let staleWhileHidden = false;

  const isDirty = createMemo(() => editing() && draftContent() !== baselineContent());
  const compareActive = createMemo(() => compareBranch() !== null);
  const isDiffFullscreen = createMemo(() => compareActive() && diffMaximized());

  const canEditCurrentFile = createMemo(() => {
    const data = fileData();
    return !!data && !data.isBinary && !data.truncated && !loadingFile();
  });

  const canSearchCurrentFile = createMemo(() => {
    const data = fileData();
    return !compareActive() && !!data && !data.isBinary && !loadingFile();
  });

  const hasOpenAppModal = () =>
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

  const currentFileGitStatus = createMemo(() => {
    const sp = selectedPath();
    if (!sp) return undefined;
    return statusMap().get(sp);
  });

  const resetEditState = () => {
    setEditing(false);
    setSaving(false);
    setBaselineContent("");
    setDraftContent("");
    setExternalDiskChange(null);
    setExternalDeleted(false);
    setHistoryInfo({ canUndo: false, canRedo: false });
    editorHandle = undefined;
  };

  const clampLeftWidth = (next: number) => {
    const totalW = containerRef?.clientWidth ?? window.innerWidth;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.filesLeftWidth.max,
      Math.max(LAYOUT_LIMITS.filesLeftWidth.min, totalW - 360)
    );
    return Math.round(clampNumber(next, LAYOUT_LIMITS.filesLeftWidth.min, dynamicMax));
  };

  // Map working tree git status per file for subtle status dot badges
  const statusMap = createMemo(() => {
    const map = new Map<string, "conflicted" | "staged" | "unstaged" | "untracked">();
    const st = repoStatus();
    if (!st) return map;
    for (const f of st.untracked) map.set(f.path, "untracked");
    for (const f of st.unstaged) map.set(f.path, "unstaged");
    for (const f of st.staged) map.set(f.path, "staged");
    for (const f of st.conflicted) map.set(f.path, "conflicted");
    return map;
  });

  const selectedEntry = createMemo(() => {
    const sp = selectedPath();
    if (!sp) return null;
    return files().find((f) => f.path === sp) ?? null;
  });

  const filteredFiles = createMemo(() => {
    const q = filterText().trim().toLowerCase();
    if (!q) return files();
    return files().filter((f) => f.path.toLowerCase().includes(q));
  });

  const treeNodes = createMemo(() => buildPathTree(filteredFiles(), true));

  const flatRows = createMemo<FlatTreeRow[]>(() => {
    const rows: FlatTreeRow[] = [];
    const searching = filterText().trim().length > 0;
    const collapsed = collapsedFolders();

    const walk = (nodes: GenericTreeNode<RepoFileEntry>[], depth: number) => {
      for (const node of nodes) {
        if (node.kind === "folder") {
          rows.push({ kind: "folder", depth, node });
          if (searching || !collapsed.has(node.key)) {
            walk(node.children, depth + 1);
          }
        } else {
          rows.push({
            kind: "file",
            depth,
            key: node.key,
            name: node.name,
            entry: node.item,
          });
        }
      }
    };
    walk(treeNodes(), 0);
    return rows;
  });

  const treeVirtualizer = createVirtualizer({
    get count() {
      return flatRows().length;
    },
    getScrollElement: () => treeScrollRef ?? null,
    estimateSize: () => 26,
    overscan: 16,
  });

  const refreshFiles = async (repoPath?: string, opts?: { silent?: boolean }) => {
    const p = repoPath ?? activeRepoPath();
    if (!p) {
      setFiles([]);
      setSelectedPath(null);
      setFileData(null);
      return;
    }
    const silent = !!opts?.silent && files().length > 0;
    const seq = ++listSeq;
    if (!silent) setLoadingList(true);
    try {
      const list = await ipc.listRepoFiles(p);
      if (seq !== listSeq || activeRepoPath() !== p) return;
      if (!areFileListsEqual(files(), list)) {
        setFiles(list);
      }
      // If current selected file was deleted, clear selection unless user has unsaved edits
      const cur = selectedPath();
      if (cur && !list.some((f) => f.path === cur)) {
        if (editing() && isDirty()) {
          setExternalDeleted(true);
        } else {
          resetEditState();
          setSelectedPath(null);
          setFileData(null);
          setBranchDiff(null);
          if (diffMaximized()) setDiffMaximized(false);
        }
      } else if (cur && externalDeleted()) {
        setExternalDeleted(false);
      }
    } catch (err) {
      if (seq === listSeq && !silent) handleError(err);
    } finally {
      if (seq === listSeq) setLoadingList(false);
    }
  };

  const openFile = async (path: string, opts?: { silent?: boolean }) => {
    const p = activeRepoPath();
    if (!p) return;
    const prevPath = selectedPath();
    const isSameLoadedFile = prevPath === path && fileData()?.path === path;
    const silent = !!opts?.silent || isSameLoadedFile;

    if (prevPath !== path) {
      setSelectedPath(path);
    }

    // Load syntax language asynchronously only when switching to another file
    if (prevPath !== path) {
      const lSeq = ++langSeq;
      const cached = getCachedLanguage(path);
      if (cached !== undefined) {
        setSyntaxLang(cached);
      } else {
        setSyntaxLang(null);
        void loadLanguage(path).then((lang) => {
          if (lSeq === langSeq) setSyntaxLang(lang);
        });
      }
    }

    const seq = ++fileSeq;
    if (!silent) setLoadingFile(true);
    try {
      const data = await ipc.readWorkingFile(p, path);
      if (seq === fileSeq && activeRepoPath() === p && selectedPath() === path) {
        if (editing() && prevPath === path) {
          if (data.isBinary || data.truncated) {
            if (isDirty()) {
              setExternalDiskChange(data);
            } else {
              resetEditState();
              setFileData(data);
            }
          } else {
            const nextNorm = normalizeLineEndings(data.content);
            if (nextNorm === baselineContent()) {
              if (!isSameFileContent(fileData(), data)) {
                setFileData(data);
              }
              setExternalDiskChange(null);
            } else if (!isDirty()) {
              setFileData(data);
              setLineEnding(detectLineEnding(data.content));
              setBaselineContent(nextNorm);
              setDraftContent(nextNorm);
              setExternalDiskChange(null);
              editorHandle?.replaceDocument(nextNorm);
            } else {
              setExternalDiskChange(data);
            }
          }
          setExternalDeleted(false);
        } else if (!isSameFileContent(fileData(), data)) {
          setFileData(data);
        }
      }
    } catch (err) {
      if (seq === fileSeq && !silent) {
        setFileData(null);
        handleError(err);
      }
    } finally {
      if (seq === fileSeq) setLoadingFile(false);
    }
  };

  const selectFile = async (path: string) => {
    if (path === selectedPath()) return;
    if (editing() && isDirty()) {
      const ok = await confirmDialog({
        title: t("filesUnsavedTitle"),
        description: t("filesUnsavedSwitchDesc"),
        detail: selectedPath() ?? undefined,
        confirmLabel: t("filesDiscardUnsavedConfirm"),
        danger: true,
      });
      if (!ok) return;
    }
    resetEditState();
    await openFile(path);
  };

  const otherLocalBranches = createMemo(() =>
    refs().filter((r) => r.kind === "local" && !r.isHead)
  );
  const allRemoteBranches = createMemo(() =>
    refs().filter((r) => r.kind === "remote")
  );
  const matchedUpstreamRef = createMemo(() =>
    resolveRemoteRefForLocal(repoStatus()?.branch)
  );

  const hasComparableBranches = createMemo(
    () => otherLocalBranches().length > 0 || allRemoteBranches().length > 0
  );

  const compareBranchOptions = createMemo<GlassSelectOption<string>[]>(() => {
    const opts: GlassSelectOption<string>[] = [];
    const seen = new Set<string>();
    const upstream = matchedUpstreamRef();

    for (const r of otherLocalBranches()) {
      seen.add(r.name);
      opts.push({
        value: r.name,
        label: r.name,
        hint: r.oid.slice(0, 7),
      });
    }
    for (const r of allRemoteBranches()) {
      seen.add(r.name);
      const shortOid = r.oid.slice(0, 7);
      opts.push({
        value: r.name,
        label: r.name,
        color: "var(--purple)",
        hint:
          r.name === upstream
            ? `${t("filesCompareUpstreamBadge")} · ${shortOid}`
            : shortOid,
      });
    }

    const activeBr = compareBranch();
    if (activeBr && !seen.has(activeBr)) {
      const refItem = refs().find(
        (r) => (r.kind === "local" || r.kind === "remote") && r.name === activeBr
      );
      opts.unshift({
        value: activeBr,
        label: activeBr,
        color: refItem?.kind === "remote" ? "var(--purple)" : undefined,
        hint: refItem ? refItem.oid.slice(0, 7) : undefined,
      });
    }
    return opts;
  });

  const pickDefaultCompareBranch = (): string | null => {
    const locals = otherLocalBranches();
    const remotes = allRemoteBranches();
    const allNames = new Set([
      ...locals.map((r) => r.name),
      ...remotes.map((r) => r.name),
    ]);

    const prev = lastCompareBranch();
    if (prev && allNames.has(prev)) return prev;

    const upstream = matchedUpstreamRef();
    if (upstream && allNames.has(upstream)) return upstream;

    for (const preferred of ["main", "master", "origin/main", "origin/master"]) {
      if (allNames.has(preferred)) return preferred;
    }

    return locals[0]?.name ?? remotes[0]?.name ?? null;
  };

  const exitCompareMode = () => {
    branchDiffSeq++;
    setCompareBranch(null);
    setBranchDiff(null);
    setLoadingBranchDiff(false);
    if (diffMaximized()) setDiffMaximized(false);
  };

  const loadBranchDiff = async (
    repoPath: string,
    filePath: string,
    branchRev: string,
    source: FileBranchCompareSource,
    reversed: boolean,
    opts?: { silent?: boolean }
  ) => {
    const seq = ++branchDiffSeq;
    const silent = !!opts?.silent && branchDiff()?.filePath === filePath;
    if (!silent) setLoadingBranchDiff(true);
    try {
      const res = await ipc.getFileBranchDiff(
        repoPath,
        filePath,
        branchRev,
        source,
        reversed,
        prefs().ignoreWhitespace,
        3
      );
      if (
        seq === branchDiffSeq &&
        activeRepoPath() === repoPath &&
        selectedPath() === filePath &&
        compareBranch() === branchRev
      ) {
        setBranchDiff(res);
      }
    } catch (err) {
      if (seq === branchDiffSeq && !silent) {
        setBranchDiff(null);
        handleError(err);
      }
    } finally {
      if (seq === branchDiffSeq) setLoadingBranchDiff(false);
    }
  };

  const startCompareFileWithBranch = async (filePath: string, branchName: string) => {
    if (filePath !== selectedPath()) {
      if (editing() && isDirty()) {
        const ok = await confirmDialog({
          title: t("filesUnsavedTitle"),
          description: t("filesUnsavedSwitchDesc"),
          detail: selectedPath() ?? undefined,
          confirmLabel: t("filesDiscardUnsavedConfirm"),
          danger: true,
        });
        if (!ok) return;
      }
      resetEditState();
      setViewerSearchOpen(false);
      setLastCompareBranch(branchName);
      setCompareBranch(branchName);
      await openFile(filePath);
      return;
    }

    if (editing()) {
      const ok = await exitEditMode();
      if (!ok) return;
    }
    setViewerSearchOpen(false);
    setLastCompareBranch(branchName);
    setCompareBranch(branchName);
  };

  const toggleToolbarCompare = () => {
    if (compareActive()) {
      exitCompareMode();
      return;
    }
    const cur = selectedPath();
    if (!cur) return;
    const targetBranch = pickDefaultCompareBranch();
    if (!targetBranch) {
      notify("info", t("filesCompareNoBranches"));
      return;
    }
    setViewerSearchOpen(false);
    setLastCompareBranch(targetBranch);
    setCompareBranch(targetBranch);
  };

  const compareContextSource = createMemo<DiffContextSource | null>(() => {
    const res = branchDiff();
    if (!res) return null;
    if (res.reversed) {
      return { kind: "compare", targetOid: res.branchOid, filePath: res.filePath };
    }
    if (res.source === "head") {
      return { kind: "compare", targetOid: "HEAD", filePath: res.filePath };
    }
    return { kind: "workingTree", filePath: res.filePath };
  });

  const compareBlameRev = createMemo<string | null>(() => {
    const res = branchDiff();
    if (!res) return null;
    if (res.reversed) return res.branchOid;
    return res.source === "head" ? "HEAD" : null;
  });

  const enterEditMode = () => {
    const data = fileData();
    if (!data || data.isBinary || data.truncated || loadingFile()) return;
    if (compareActive()) exitCompareMode();
    setViewerSearchOpen(false);
    const eol = detectLineEnding(data.content);
    const norm = normalizeLineEndings(data.content);
    setLineEnding(eol);
    setBaselineContent(norm);
    setDraftContent(norm);
    setExternalDiskChange(null);
    setExternalDeleted(false);
    setHistoryInfo({ canUndo: false, canRedo: false });
    setEditing(true);
  };

  const exitEditMode = async (): Promise<boolean> => {
    if (!editing()) return true;
    if (isDirty()) {
      const ok = await confirmDialog({
        title: t("filesUnsavedTitle"),
        description: t("filesUnsavedExitDesc"),
        detail: selectedPath() ?? undefined,
        confirmLabel: t("filesDiscardUnsavedConfirm"),
        danger: true,
      });
      if (!ok) return false;
    }
    const pendingDisk = externalDiskChange();
    resetEditState();
    if (pendingDisk) {
      setFileData(pendingDisk);
    }
    return true;
  };

  const saveFile = async () => {
    const p = activeRepoPath();
    const cur = selectedPath();
    if (!p || !cur || !editing() || saving()) return;

    const currentNorm = editorHandle?.getValue() ?? draftContent();
    if (currentNorm === baselineContent() && !externalDiskChange()) return;

    const payload = restoreLineEndings(currentNorm, lineEnding());
    setSaving(true);
    try {
      const saved = await ipc.writeWorkingFile(p, cur, payload);
      if (activeRepoPath() !== p || selectedPath() !== cur) return;
      setFileData(saved);
      setBaselineContent(currentNorm);
      setDraftContent(currentNorm);
      setExternalDiskChange(null);
      setExternalDeleted(false);
      notify("success", t("filesSaved"));
      void refreshStatusAndOp(p);
    } catch (err) {
      handleError(err);
    } finally {
      setSaving(false);
    }
  };

  const revertUnsavedChanges = () => {
    if (!editing() || !isDirty()) return;
    const base = baselineContent();
    setDraftContent(base);
    editorHandle?.replaceDocument(base);
    editorHandle?.focus();
  };

  const reloadExternalDiskChange = () => {
    const disk = externalDiskChange();
    if (!disk) return;
    if (disk.isBinary || disk.truncated) {
      resetEditState();
      setFileData(disk);
      return;
    }
    const eol = detectLineEnding(disk.content);
    const norm = normalizeLineEndings(disk.content);
    setFileData(disk);
    setLineEnding(eol);
    setBaselineContent(norm);
    setDraftContent(norm);
    setExternalDiskChange(null);
    setExternalDeleted(false);
    editorHandle?.replaceDocument(norm);
    editorHandle?.focus();
  };

  const syncVisibleFilesSilently = (p: string) => {
    void refreshFiles(p, { silent: true }).then(() => {
      if (activeRepoPath() !== p) return;
      const cur = selectedPath();
      if (cur) {
        void openFile(cur, { silent: true });
        const br = compareBranch();
        if (br && compareSource() === "workingTree") {
          void loadBranchDiff(p, cur, br, "workingTree", compareReversed(), { silent: true });
        }
      }
    });
  };

  // Reload file tree when repository changes
  createEffect(
    on(activeRepoPath, (p) => {
      staleWhileHidden = false;
      resetEditState();
      exitCompareMode();
      setLastCompareBranch(null);
      setCompareSource("workingTree");
      setCompareReversed(false);
      setViewerSearchOpen(false);
      setActiveMatchIdx(0);
      setSelectedPath(null);
      setFileData(null);
      setFilterText("");
      setCollapsedFolders(new Set<string>());
      if (p) {
        void refreshFiles(p);
      } else {
        setFiles([]);
      }
    })
  );

  // Fetch file-level branch diff whenever compare parameters or selected file change
  createEffect(
    on(
      () =>
        [
          activeRepoPath(),
          selectedPath(),
          compareBranch(),
          compareSource(),
          compareReversed(),
          prefs().ignoreWhitespace,
        ] as const,
      ([p, sp, br, src, rev]) => {
        if (!p || !sp || !br) {
          branchDiffSeq++;
          setBranchDiff(null);
          setLoadingBranchDiff(false);
          return;
        }
        void loadBranchDiff(p, sp, br, src, rev);
      }
    )
  );

  // Refresh branch diff when target branch OID or HEAD OID changes, or exit if branch is deleted
  const trackedCompareBranchOid = createMemo(() => {
    const br = compareBranch();
    if (!br) return null;
    const all = refs();
    if (all.length === 0) return undefined;
    const found = all.find(
      (r) => (r.kind === "local" || r.kind === "remote") && r.name === br
    );
    return found ? found.oid : "__MISSING__";
  });

  createEffect(
    on(
      () => [trackedCompareBranchOid(), repoStatus()?.headOid] as const,
      ([branchOid]) => {
        const p = activeRepoPath();
        const sp = selectedPath();
        const br = compareBranch();
        if (!p || !sp || !br) return;
        if (branchOid === "__MISSING__") {
          exitCompareMode();
          notify("info", t("filesCompareBranchDeleted", { branch: br }));
          return;
        }
        const curDiff = branchDiff();
        const branchMoved = !!branchOid && !!curDiff && curDiff.branchOid !== branchOid;
        if (branchMoved || compareSource() === "head") {
          void loadBranchDiff(p, sp, br, compareSource(), compareReversed(), { silent: true });
        }
      },
      { defer: true }
    )
  );

  // Scoped keyboard shortcuts for Files view (Cmd/Ctrl+E edit, Cmd/Ctrl+S save, Cmd/Ctrl+F find in viewer)
  createEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeView() !== "files" || activeDialog()) return;

      if (e.key === "Escape") {
        if (
          !editing() &&
          viewerSearchOpen() &&
          fileMenu() === null &&
          !hasOpenAppModal()
        ) {
          e.preventDefault();
          e.stopPropagation();
          closeViewerSearch();
        } else if (
          !editing() &&
          compareActive() &&
          fileMenu() === null &&
          !hasOpenAppModal() &&
          !document.querySelector(".glass-select-menu")
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (diffMaximized()) {
            setDiffMaximized(false);
          } else {
            exitCompareMode();
          }
        }
        return;
      }

      if (e.key === "F3" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (!editing() && viewerSearchOpen() && viewerSearchResult().matches.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          jumpToMatch(e.shiftKey ? -1 : 1);
        }
        return;
      }

      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();

      if (key === "f" && !editing() && canSearchCurrentFile() && !hasOpenAppModal()) {
        e.preventDefault();
        e.stopPropagation();
        openViewerSearch();
        return;
      }

      if (key === "s" && editing()) {
        e.preventDefault();
        e.stopPropagation();
        void saveFile();
        return;
      }

      if (key === "e") {
        const target = e.target as HTMLElement | null;
        const isPlainInput =
          !!target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT") &&
          !target.closest(".cm-editor");
        if (isPlainInput) return;

        if (editing()) {
          e.preventDefault();
          e.stopPropagation();
          void exitEditMode();
        } else if (canEditCurrentFile()) {
          e.preventDefault();
          e.stopPropagation();
          enterEditMode();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  // Silently refresh file list & selected file content when working tree changes while visible
  createEffect(
    on(
      worktreeChangeSeq,
      () => {
        const p = activeRepoPath();
        if (!p) return;
        if (activeView() !== "files") {
          staleWhileHidden = true;
          return;
        }
        staleWhileHidden = false;
        syncVisibleFilesSilently(p);
      },
      { defer: true }
    )
  );

  // Re-measure virtualizer and sync if stale when switching back to Files view
  createEffect(
    on(
      activeView,
      (v) => {
        if (v === "files") {
          requestAnimationFrame(() => treeVirtualizer.measure());
          if (staleWhileHidden) {
            staleWhileHidden = false;
            const p = activeRepoPath();
            if (p) syncVisibleFilesSilently(p);
          }
        }
      },
      { defer: true }
    )
  );

  const toggleFolder = (key: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const expandAll = () => setCollapsedFolders(new Set<string>());
  const collapseAll = () => {
    setCollapsedFolders(new Set(collectGenericFolderKeys(treeNodes())));
  };

  const contentLines = createMemo(() => {
    const data = fileData();
    if (!data || data.isBinary || !data.content) return [];
    return data.content.split(/\r?\n/);
  });

  const highlightedLines = createMemo(() => {
    const data = fileData();
    if (!data || data.isBinary || !data.content) return [];
    return highlightCodeLines(data.content, syntaxLang());
  });

  const viewerSearchResult = createMemo(() => {
    if (!viewerSearchOpen() || editing() || !canSearchCurrentFile()) {
      return searchLines([], "", {
        caseSensitive: false,
        wholeWord: false,
        useRegex: false,
      });
    }
    return searchLines(contentLines(), viewerSearchQuery(), {
      caseSensitive: viewerSearchCaseSensitive(),
      wholeWord: viewerSearchWholeWord(),
      useRegex: viewerSearchRegex(),
    });
  });

  const activeMatch = createMemo(() => {
    const list = viewerSearchResult().matches;
    if (list.length === 0) return null;
    const idx = activeMatchIdx();
    return list[idx >= 0 && idx < list.length ? idx : 0] ?? null;
  });

  // Reset active match cursor when search parameters or file content change
  createEffect(
    on(
      () => [
        viewerSearchQuery(),
        viewerSearchCaseSensitive(),
        viewerSearchWholeWord(),
        viewerSearchRegex(),
        contentLines(),
      ],
      () => {
        setActiveMatchIdx(0);
      }
    )
  );

  // Scroll the active search match into view inside the viewer container only
  createEffect(() => {
    const open = viewerSearchOpen();
    const isEdit = editing();
    const match = activeMatch();
    if (!open || isEdit || !match) return;
    requestAnimationFrame(() => {
      const scroller = viewerScrollRef;
      if (!scroller) return;
      const el = scroller.querySelector<HTMLElement>('[data-search-match-active="true"]');
      if (!el) return;
      const cRect = scroller.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();

      const vMargin = Math.min(36, cRect.height / 4);
      if (eRect.top < cRect.top + vMargin || eRect.bottom > cRect.bottom - vMargin) {
        const targetTop =
          scroller.scrollTop + (eRect.top - cRect.top) - (cRect.height - eRect.height) / 2;
        scroller.scrollTop = Math.max(0, targetTop);
      }

      const hLeftPad = 60;
      const hRightPad = 24;
      if (eRect.left < cRect.left + hLeftPad) {
        const targetLeft = scroller.scrollLeft + (eRect.left - cRect.left) - hLeftPad;
        scroller.scrollLeft = Math.max(0, targetLeft);
      } else if (eRect.right > cRect.right - hRightPad) {
        const targetLeft = scroller.scrollLeft + (eRect.right - cRect.right) + hRightPad;
        scroller.scrollLeft = Math.max(0, targetLeft);
      }
    });
  });

  const openViewerSearch = () => {
    if (editing() || !canSearchCurrentFile()) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && viewerScrollRef) {
      const anchor = sel.anchorNode;
      const focus = sel.focusNode;
      if (
        anchor &&
        focus &&
        viewerScrollRef.contains(anchor) &&
        viewerScrollRef.contains(focus)
      ) {
        const text = sel.toString();
        if (text.length > 0 && text.length <= 200 && !text.includes("\n") && !text.includes("\r")) {
          setViewerSearchQuery(text);
        }
      }
    }
    setViewerSearchOpen(true);
    requestAnimationFrame(() => {
      viewerSearchInputRef?.focus();
      viewerSearchInputRef?.select();
    });
  };

  const closeViewerSearch = () => {
    setViewerSearchOpen(false);
  };

  const toggleViewerSearch = () => {
    if (viewerSearchOpen()) {
      closeViewerSearch();
    } else {
      openViewerSearch();
    }
  };

  const jumpToMatch = (delta: 1 | -1) => {
    const count = viewerSearchResult().matches.length;
    if (count === 0) return;
    setActiveMatchIdx((prev) => {
      const cur = prev >= 0 && prev < count ? prev : 0;
      return (cur + delta + count) % count;
    });
  };

  const statusDotColor = (st: "conflicted" | "staged" | "unstaged" | "untracked") => {
    switch (st) {
      case "conflicted":
        return "var(--danger)";
      case "staged":
        return "var(--success)";
      case "unstaged":
        return "var(--warning)";
      case "untracked":
        return "var(--accent)";
    }
  };

  const fileMenuHeader = (): ContextMenuHeader | undefined => {
    const m = fileMenu();
    if (!m) return undefined;
    return {
      badge: m.entry.tracked ? t("badgeFile") : t("filesUntracked"),
      badgeColor: m.entry.tracked ? "var(--accent)" : "var(--warning)",
      title: m.entry.path,
    };
  };

  const buildFileMenuItems = (): ContextMenuEntry[] => {
    const m = fileMenu();
    const p = activeRepoPath();
    if (!m || !p) return [];
    const entry = m.entry;
    const sep = p.includes("\\") ? "\\" : "/";
    const fullPath = `${p.replace(/[\\/]$/, "")}${sep}${entry.path.replace(/\//g, sep)}`;

    const items: ContextMenuEntry[] = [];
    if (entry.tracked) {
      items.push(
        {
          kind: "item",
          label: t("fileHistory"),
          icon: <History size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: () => setFileHistoryTarget({ filePath: entry.path }),
        },
        {
          kind: "item",
          label: t("blame"),
          icon: <FileSearch size={13} class="opacity-75" />,
          onSelect: () => setBlameTarget({ filePath: entry.path, rev: null }),
        },
        {
          kind: "item",
          label: t("viewInHistory"),
          icon: <Search size={13} class="opacity-75" />,
          onSelect: () => {
            setHistoryFileFilter(entry.path);
            setActiveView("history");
            void loadHistory(true);
          },
        }
      );
    }

    const upstream = matchedUpstreamRef();
    const compareBranchItems: ContextMenuEntry[] = [];
    for (const local of otherLocalBranches()) {
      compareBranchItems.push({
        kind: "item",
        label: local.name,
        icon: <GitBranch size={12} class="opacity-75" />,
        onSelect: () => void startCompareFileWithBranch(entry.path, local.name),
      });
    }
    if (otherLocalBranches().length > 0 && allRemoteBranches().length > 0) {
      compareBranchItems.push({ kind: "separator" });
    }
    for (const rem of allRemoteBranches()) {
      compareBranchItems.push({
        kind: "item",
        label: rem.name,
        icon: <Globe size={12} style={{ color: "var(--purple)" }} />,
        badge: rem.name === upstream ? t("filesCompareUpstreamBadge") : undefined,
        onSelect: () => void startCompareFileWithBranch(entry.path, rem.name),
      });
    }
    items.push(
      {
        kind: "submenu",
        label: t("compareWithBranch"),
        icon: <GitCompareArrows size={13} style={{ color: "var(--accent)" }} />,
        disabled: compareBranchItems.length === 0,
        searchable: true,
        searchPlaceholder: t("compareSearchBranchPlaceholder"),
        emptyText: t("compareNoMatchingBranches"),
        items: compareBranchItems,
      },
      { kind: "separator" }
    );

    items.push(
      {
        kind: "item",
        label: t("revealInFinder"),
        icon: <FolderOpen size={13} class="opacity-75" />,
        onSelect: () => void ipc.revealInFileManager(p, entry.path).catch(handleError),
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
          void navigator.clipboard.writeText(fullPath);
          notify("info", `${t("copiedToClipboard")}: ${fullPath}`);
        },
      }
    );
    return items;
  };

  return (
    <div ref={containerRef} class="flex h-full min-h-0 overflow-hidden">
      {/* Left: Checked-out File Directory Tree */}
      <Show when={!isDiffFullscreen()}>
      <div
        class="glass-panel flex shrink-0 flex-col overflow-hidden rounded-2xl"
        style={{ width: `${layout.filesLeftWidth}px` }}
      >
        <div
          class="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
          style={{ "border-color": "var(--divider)" }}
        >
          <div class="flex min-w-0 items-center gap-1.5">
            <FolderTree size={14} style={{ color: "var(--accent)" }} />
            <span class="text-[12px] font-semibold truncate">{t("files")}</span>
            <span
              class="rounded-full px-1.5 py-0.2 text-[10px] font-mono text-[var(--text-muted)]"
              style={{ background: "var(--glass-pill-bg)" }}
            >
              {filteredFiles().length}
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              class="glass-btn !p-1"
              title={t("expandAllFolders")}
              onClick={expandAll}
            >
              <ChevronsUpDown size={12} />
            </button>
            <button
              type="button"
              class="glass-btn !p-1"
              title={t("collapseAllFolders")}
              onClick={collapseAll}
            >
              <ChevronsDownUp size={12} />
            </button>
            <button
              type="button"
              class="glass-btn !p-1"
              title={t("filesRefresh")}
              onClick={() => {
                const p = activeRepoPath();
                if (!p) return;
                void refreshFiles(p).then(() => {
                  if (activeRepoPath() !== p) return;
                  const cur = selectedPath();
                  if (cur) {
                    void openFile(cur, { silent: true });
                    const br = compareBranch();
                    if (br) {
                      void loadBranchDiff(p, cur, br, compareSource(), compareReversed());
                    }
                  }
                });
              }}
            >
              <RefreshCw size={12} class={loadingList() ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        {/* Filter input */}
        <div class="shrink-0 border-b px-2 py-1.5" style={{ "border-color": "var(--divider)" }}>
          <div class="relative flex items-center">
            <Search size={12} class="pointer-events-none absolute left-2 opacity-50" />
            <input
              class="glass-input w-full !py-1 !pl-7 !pr-6 text-[11.5px]"
              placeholder={t("filesSearchPlaceholder")}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              autocorrect="off"
              value={filterText()}
              onInput={(e) => setFilterText(e.currentTarget.value)}
            />
            <Show when={filterText().length > 0}>
              <button
                type="button"
                class="absolute right-1.5 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                onClick={() => setFilterText("")}
              >
                <X size={11} />
              </button>
            </Show>
          </div>
        </div>

        {/* Virtualized Directory Tree */}
        <div ref={treeScrollRef} class="min-h-0 flex-1 overflow-auto p-1.5">
          <Show
            when={!loadingList() || files().length > 0}
            fallback={
              <div class="flex items-center justify-center gap-2 py-10 text-[12px] text-[var(--text-muted)]">
                <Loader2 size={14} class="animate-spin" />
                <span>{t("filesLoadingList")}</span>
              </div>
            }
          >
            <Show
              when={flatRows().length > 0}
              fallback={
                <div class="px-3 py-10 text-center text-[12px] text-[var(--text-muted)]">
                  {files().length === 0 ? t("filesEmpty") : t("filesNoMatch")}
                </div>
              }
            >
              <div
                style={{
                  height: `${treeVirtualizer.getTotalSize()}px`,
                  width: "100%",
                  position: "relative",
                }}
              >
                <For each={treeVirtualizer.getVirtualItems()}>
                  {(vItem) => {
                    const row = () => flatRows()[vItem.index];
                    return (
                      <Show when={row()}>
                        {(r) => (
                          <div
                            style={{
                              position: "absolute",
                              top: 0,
                              left: 0,
                              width: "100%",
                              height: `${vItem.size}px`,
                              transform: `translateY(${vItem.start}px)`,
                            }}
                          >
                            <Show
                              when={r().kind === "folder"}
                              fallback={(() => {
                                const fileRow = r() as Extract<FlatTreeRow, { kind: "file" }>;
                                const isSel = () => selectedPath() === fileRow.entry.path;
                                const isMenuTarget = () =>
                                  fileMenu()?.entry.path === fileRow.entry.path;
                                const st = () => statusMap().get(fileRow.entry.path);
                                return (
                                  <div
                                    class={`group flex h-full items-center gap-1.5 rounded-lg pr-2 text-[12px] cursor-pointer select-none ${
                                      isSel()
                                        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                                        : "hover:bg-black/5 dark:hover:bg-white/5"
                                    }`}
                                    style={{
                                      "padding-left": `${8 + fileRow.depth * 14}px`,
                                      "box-shadow": isMenuTarget()
                                        ? "inset 0 0 0 1px var(--accent)"
                                        : undefined,
                                    }}
                                    title={fileRow.entry.path}
                                    onClick={() => void selectFile(fileRow.entry.path)}
                                    onMouseDown={preventContextMenuSelection}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      window.getSelection()?.removeAllRanges();
                                      setFileMenu({
                                        entry: fileRow.entry,
                                        x: e.clientX,
                                        y: e.clientY,
                                      });
                                    }}
                                  >
                                    <FileCode2 size={12.5} class="shrink-0 opacity-70" />
                                    <span class="truncate flex-1">{fileRow.name}</span>
                                    <Show when={isSel() && isDirty()}>
                                      <span
                                        class="h-2 w-2 shrink-0 rounded-full ring-2 ring-[var(--warning)]/30"
                                        style={{ background: "var(--warning)" }}
                                        title={t("filesUnsaved")}
                                      />
                                    </Show>
                                    <Show when={!(isSel() && isDirty()) && st()}>
                                      {(state) => (
                                        <span
                                          class="h-1.5 w-1.5 shrink-0 rounded-full"
                                          style={{ background: statusDotColor(state()) }}
                                        />
                                      )}
                                    </Show>
                                    <Show when={fileRow.entry.tracked}>
                                      <button
                                        type="button"
                                        class="hidden group-hover:inline-flex shrink-0 rounded p-0.5 text-[var(--text-secondary)] hover:bg-black/10 dark:hover:bg-white/10 hover:text-[var(--accent)] cursor-pointer"
                                        title={t("fileHistory")}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setFileHistoryTarget({ filePath: fileRow.entry.path });
                                        }}
                                      >
                                        <History size={11.5} />
                                      </button>
                                    </Show>
                                  </div>
                                );
                              })()}
                            >
                              {(() => {
                                const folderRow = r() as Extract<FlatTreeRow, { kind: "folder" }>;
                                const isOpen = () =>
                                  filterText().trim().length > 0 ||
                                  !collapsedFolders().has(folderRow.node.key);
                                return (
                                  <div
                                    class="flex h-full items-center gap-1 rounded-lg pr-2 text-[12px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                                    style={{ "padding-left": `${6 + folderRow.depth * 14}px` }}
                                    onClick={() => toggleFolder(folderRow.node.key)}
                                  >
                                    <ChevronRight
                                      size={12}
                                      class={`chevron-rot shrink-0 opacity-60 ${
                                        isOpen() ? "open" : ""
                                      }`}
                                    />
                                    <Show
                                      when={isOpen()}
                                      fallback={<Folder size={13} class="shrink-0 opacity-75" style={{ color: "var(--accent)" }} />}
                                    >
                                      <FolderOpen size={13} class="shrink-0 opacity-85" style={{ color: "var(--accent)" }} />
                                    </Show>
                                    <span class="truncate flex-1 font-medium">
                                      {folderRow.node.name}
                                    </span>
                                    <span class="shrink-0 text-[10px] font-mono opacity-45">
                                      {folderRow.node.fileCount}
                                    </span>
                                  </div>
                                );
                              })()}
                            </Show>
                          </div>
                        )}
                      </Show>
                    );
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </div>

      <ResizeHandle
        orientation="vertical"
        variant="gap"
        title={t("resizeWidthHint")}
        onDragStart={() => {
          leftDragStartWidth = layout.filesLeftWidth;
        }}
        onDrag={(dx) => {
          updateLayout("filesLeftWidth", clampLeftWidth(leftDragStartWidth + dx));
        }}
        onDragEnd={persistLayout}
        onStep={(step) => {
          updateLayout("filesLeftWidth", clampLeftWidth(layout.filesLeftWidth + step), true);
        }}
        onReset={() => resetLayoutKey("filesLeftWidth")}
      />
      </Show>

      {/* Right: Syntax-highlighted File Content Viewer */}
      <div class="glass-panel flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl">
        <Show
          when={selectedPath()}
          fallback={
            <div class="flex flex-1 flex-col items-center justify-center gap-2.5 p-8 text-center text-[var(--text-muted)]">
              <FileText size={32} class="opacity-35" />
              <p class="max-w-sm text-[12.5px]">{t("filesSelectPrompt")}</p>
            </div>
          }
        >
          {(curPath) => (
            <>
              {/* File Toolbar */}
              <div
                class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
                style={{ "border-color": "var(--divider)" }}
              >
                <div class="flex min-w-0 items-center gap-2">
                  <FileCode2 size={14} class="shrink-0" style={{ color: "var(--accent)" }} />
                  <span class="truncate font-mono text-[12px] font-medium select-text">
                    {curPath()}
                  </span>
                  <Show when={isDirty()}>
                    <span
                      class="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.2 text-[10px] font-medium"
                      style={{
                        background: "var(--warning-soft, rgba(245, 158, 11, 0.16))",
                        color: "var(--warning)",
                      }}
                    >
                      <span
                        class="h-1.5 w-1.5 rounded-full"
                        style={{ background: "var(--warning)" }}
                      />
                      {t("filesUnsaved")}
                    </span>
                  </Show>
                  <Show when={selectedEntry() && !selectedEntry()!.tracked}>
                    <span
                      class="shrink-0 rounded-full px-1.5 py-0.2 text-[10px] font-medium"
                      style={{
                        background: "var(--warning-soft, rgba(245, 158, 11, 0.16))",
                        color: "var(--warning)",
                      }}
                    >
                      {t("filesUntracked")}
                    </span>
                  </Show>
                  <Show when={!editing() ? fileData() : null}>
                    {(d) => (
                      <span class="shrink-0 text-[11px] font-mono text-[var(--text-muted)]">
                        {formatFileSize(d().size)}
                        <Show when={!d().isBinary}>
                          {" · "}
                          {t("filesLines").replace("{count}", String(d().lineCount))}
                        </Show>
                      </span>
                    )}
                  </Show>
                </div>

                <Show
                  when={editing()}
                  fallback={
                    <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Show when={fileData() && !fileData()!.isBinary}>
                        <button
                          type="button"
                          class="glass-btn glass-btn-primary !py-1 !px-2.5 text-[11.5px]"
                          disabled={!canEditCurrentFile()}
                          title={
                            fileData()?.truncated
                              ? t("filesEditTruncatedDisabled")
                              : `${t("filesEdit")} (${MOD_KEY_LABEL}E)`
                          }
                          onClick={enterEditMode}
                          ref={attachSheen}
                        >
                          <Pencil size={12} />
                          <span>{t("filesEdit")}</span>
                        </button>
                      </Show>
                      <button
                        type="button"
                        class={`glass-btn !py-1 !px-2 text-[11.5px] ${
                          compareActive() ? "!border-[var(--accent)]" : ""
                        }`}
                        style={
                          compareActive()
                            ? { background: "var(--accent-soft)", color: "var(--accent)" }
                            : undefined
                        }
                        disabled={!compareActive() && !hasComparableBranches()}
                        title={
                          hasComparableBranches() || compareActive()
                            ? t("filesCompareBranchHint")
                            : t("filesCompareNoBranches")
                        }
                        onClick={toggleToolbarCompare}
                      >
                        <GitCompareArrows size={12.5} />
                        <span>{t("filesCompareBranch")}</span>
                      </button>
                      <Show when={currentFileGitStatus() && currentFileGitStatus() !== "conflicted"}>
                        <button
                          type="button"
                          class="glass-btn !py-1 !px-2 text-[11.5px]"
                          style={{ color: "var(--accent)" }}
                          title={t("filesGoToChangesHint")}
                          onClick={() => openFileInChanges(curPath())}
                        >
                          <FileDiff size={12.5} />
                          <span>{t("filesGoToChanges")}</span>
                        </button>
                      </Show>
                      <Show when={currentFileGitStatus() === "conflicted"}>
                        <button
                          type="button"
                          class="glass-btn glass-btn-danger !py-1 !px-2 text-[11.5px]"
                          onClick={() => {
                            setActiveConflictFile(curPath());
                            setActiveView("conflict");
                          }}
                        >
                          <AlertTriangle size={12.5} />
                          <span>{t("resolveConflicts")}</span>
                        </button>
                      </Show>
                      <Show when={selectedEntry()?.tracked ?? true}>
                        <button
                          type="button"
                          class="glass-btn !py-1 !px-2 text-[11.5px]"
                          onClick={() => setFileHistoryTarget({ filePath: curPath() })}
                        >
                          <History size={12.5} />
                          <span>{t("fileHistory")}</span>
                        </button>
                        <button
                          type="button"
                          class="glass-btn !py-1 !px-2 text-[11.5px]"
                          onClick={() => setBlameTarget({ filePath: curPath(), rev: null })}
                        >
                          <FileSearch size={12.5} />
                          <span>{t("blame")}</span>
                        </button>
                      </Show>
                      <Show when={!compareActive() && fileData() && !fileData()!.isBinary}>
                        <button
                          type="button"
                          class={`glass-btn !p-1.5 ${
                            viewerSearchOpen() ? "!border-[var(--accent)]" : ""
                          }`}
                          style={
                            viewerSearchOpen()
                              ? { background: "var(--accent-soft)", color: "var(--accent)" }
                              : undefined
                          }
                          title={`${t("filesFindInFile")} (${MOD_KEY_LABEL}F)`}
                          onClick={toggleViewerSearch}
                        >
                          <Search size={12.5} />
                        </button>
                      </Show>
                      <Show when={fileData() && !fileData()!.isBinary && fileData()!.content}>
                        <button
                          type="button"
                          class="glass-btn !p-1.5"
                          title={t("filesCopyContent")}
                          onClick={() => {
                            const text = fileData()?.content ?? "";
                            void navigator.clipboard.writeText(text);
                            notify("info", t("filesContentCopied"));
                          }}
                        >
                          <Copy size={12.5} />
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="glass-btn !p-1.5"
                        title={t("revealInFinder")}
                        onClick={() => {
                          const p = activeRepoPath();
                          if (p) void ipc.revealInFileManager(p, curPath()).catch(handleError);
                        }}
                      >
                        <FolderOpen size={12.5} />
                      </button>
                    </div>
                  }
                >
                  <div class="flex shrink-0 flex-wrap items-center gap-1">
                    <button
                      type="button"
                      class="glass-btn !p-1.5"
                      title={`${t("filesFindReplace")} (${MOD_KEY_LABEL}F)`}
                      onClick={() => editorHandle?.openSearch()}
                    >
                      <Search size={12.5} />
                    </button>
                    <button
                      type="button"
                      class={`glass-btn !p-1.5 ${wordWrap() ? "!border-[var(--accent)]" : ""}`}
                      style={
                        wordWrap()
                          ? { background: "var(--accent-soft)", color: "var(--accent)" }
                          : undefined
                      }
                      title={t("filesWordWrap")}
                      onClick={() => setWordWrap((v) => !v)}
                    >
                      <WrapText size={12.5} />
                    </button>
                    <button
                      type="button"
                      class="glass-btn !p-1.5"
                      disabled={!historyInfo().canUndo}
                      title={`${t("filesUndo")} (${MOD_KEY_LABEL}Z)`}
                      onClick={() => editorHandle?.undo()}
                    >
                      <Undo2 size={12.5} />
                    </button>
                    <button
                      type="button"
                      class="glass-btn !p-1.5"
                      disabled={!historyInfo().canRedo}
                      title={`${t("filesRedo")} (${MOD_KEY_LABEL}⇧Z)`}
                      onClick={() => editorHandle?.redo()}
                    >
                      <Redo2 size={12.5} />
                    </button>
                    <Show when={isDirty()}>
                      <button
                        type="button"
                        class="glass-btn !p-1.5"
                        title={t("filesRevertUnsaved")}
                        onClick={revertUnsavedChanges}
                      >
                        <RotateCcw size={12.5} />
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="glass-btn glass-btn-primary !py-1 !px-2.5 text-[11.5px]"
                      disabled={saving() || (!isDirty() && !externalDiskChange())}
                      title={`${t("filesSave")} (${MOD_KEY_LABEL}S)`}
                      onClick={() => void saveFile()}
                      ref={attachSheen}
                    >
                      <Show
                        when={!saving()}
                        fallback={<Loader2 size={12} class="animate-spin" />}
                      >
                        <Save size={12} />
                      </Show>
                      <span>{saving() ? t("filesSaving") : t("filesSave")}</span>
                    </button>
                    <button
                      type="button"
                      class="glass-btn !py-1 !px-2 text-[11.5px]"
                      title={`${t("filesExitEdit")} (${MOD_KEY_LABEL}E)`}
                      onClick={() => void exitEditMode()}
                    >
                      <Eye size={12.5} />
                      <span>{t("filesExitEdit")}</span>
                    </button>
                  </div>
                </Show>
              </div>

              <Show when={!editing() && compareActive()}>
                {(() => {
                  const BranchSideControl = (sideProps: { badge: string; isBase: boolean }) => (
                    <div class="flex min-w-0 items-center gap-1.5">
                      <span
                        class="shrink-0 rounded px-1.5 py-[1px] font-mono text-[9.5px] font-bold tracking-wide"
                        style={{
                          background: sideProps.isBase
                            ? "var(--purple-soft)"
                            : "var(--accent-soft)",
                          color: sideProps.isBase ? "var(--purple)" : "var(--accent)",
                        }}
                      >
                        {sideProps.badge}
                      </span>
                      <GlassSelect
                        size="xs"
                        searchable
                        minMenuWidth={240}
                        class="min-w-[148px] max-w-[260px] font-mono"
                        value={compareBranch() ?? ""}
                        options={compareBranchOptions()}
                        searchPlaceholder={t("compareSearchBranchPlaceholder")}
                        emptyText={t("compareNoMatchingBranches")}
                        onChange={(val) => {
                          setLastCompareBranch(val);
                          setCompareBranch(val);
                        }}
                      />
                      <Show when={branchDiff()?.branchShortOid}>
                        {(oid) => (
                          <span class="hidden shrink-0 font-mono text-[10.5px] text-[var(--text-muted)] md:inline">
                            {oid()}
                          </span>
                        )}
                      </Show>
                    </div>
                  );

                  const CurrentSideControl = (sideProps: { badge: string; isBase: boolean }) => (
                    <div class="flex shrink-0 items-center gap-1.5">
                      <span
                        class="shrink-0 rounded px-1.5 py-[1px] font-mono text-[9.5px] font-bold tracking-wide"
                        style={{
                          background: sideProps.isBase
                            ? "var(--purple-soft)"
                            : "var(--accent-soft)",
                          color: sideProps.isBase ? "var(--purple)" : "var(--accent)",
                        }}
                      >
                        {sideProps.badge}
                      </span>
                      <div
                        class="inline-flex items-center rounded-lg p-0.5 text-[11px]"
                        style={{ background: "var(--glass-pill-bg)" }}
                      >
                        <button
                          type="button"
                          class={`rounded-md px-2 py-0.5 cursor-pointer transition-colors ${
                            compareSource() === "workingTree"
                              ? "font-semibold"
                              : "opacity-65 hover:opacity-100"
                          }`}
                          style={
                            compareSource() === "workingTree"
                              ? { background: "var(--accent-soft)", color: "var(--accent)" }
                              : undefined
                          }
                          title={t("filesCompareWorkingTreeHint")}
                          onClick={() => setCompareSource("workingTree")}
                        >
                          {t("filesCompareWorkingTree")}
                        </button>
                        <button
                          type="button"
                          class={`rounded-md px-2 py-0.5 font-mono cursor-pointer transition-colors ${
                            compareSource() === "head"
                              ? "font-semibold"
                              : "opacity-65 hover:opacity-100"
                          }`}
                          style={
                            compareSource() === "head"
                              ? { background: "var(--accent-soft)", color: "var(--accent)" }
                              : undefined
                          }
                          title={
                            repoStatus()?.branch
                              ? `${t("filesCompareHeadHint")} (${repoStatus()!.branch})`
                              : t("filesCompareHeadHint")
                          }
                          onClick={() => setCompareSource("head")}
                        >
                          {t("filesCompareHead")}
                        </button>
                      </div>
                    </div>
                  );

                  return (
                    <div
                      class="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5"
                      style={{
                        "border-color": "var(--divider)",
                        background: "var(--glass-bg-subtle)",
                      }}
                    >
                      <Show
                        when={!compareReversed()}
                        fallback={
                          <>
                            <CurrentSideControl badge={t("badgeBase")} isBase={true} />
                            <button
                              type="button"
                              class="glass-btn !p-1 shrink-0"
                              title={t("compareSwap")}
                              onClick={() => setCompareReversed((v) => !v)}
                            >
                              <ArrowLeftRight size={12} />
                            </button>
                            <BranchSideControl badge={t("badgeTarget")} isBase={false} />
                          </>
                        }
                      >
                        <BranchSideControl badge={t("badgeBase")} isBase={true} />
                        <button
                          type="button"
                          class="glass-btn !p-1 shrink-0"
                          title={t("compareSwap")}
                          onClick={() => setCompareReversed((v) => !v)}
                        >
                          <ArrowLeftRight size={12} />
                        </button>
                        <CurrentSideControl badge={t("badgeTarget")} isBase={false} />
                      </Show>

                      <Show when={loadingBranchDiff()}>
                        <Loader2 size={11.5} class="shrink-0 animate-spin opacity-60" />
                      </Show>

                      <button
                        type="button"
                        class="glass-btn ml-auto !py-0.5 !px-2 text-[11px] shrink-0"
                        title={`${t("compareExit")} (Esc)`}
                        onClick={exitCompareMode}
                      >
                        <X size={11.5} />
                        <span>{t("filesCompareBackToSource")}</span>
                      </button>
                    </div>
                  );
                })()}
              </Show>

              <Show when={!compareActive() && fileData()?.truncated}>
                <div
                  class="shrink-0 border-b px-3 py-1 text-[11px]"
                  style={{
                    "border-color": "var(--divider)",
                    background: "var(--warning-soft, rgba(245, 158, 11, 0.14))",
                    color: "var(--warning)",
                  }}
                >
                  {t("filesTruncatedNotice")}
                </div>
              </Show>

              <Show when={editing() && externalDiskChange()}>
                <div
                  class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11.5px]"
                  style={{
                    "border-color": "var(--divider)",
                    background: "var(--warning-soft, rgba(245, 158, 11, 0.14))",
                    color: "var(--warning)",
                  }}
                >
                  <div class="flex items-center gap-1.5">
                    <AlertTriangle size={13} class="shrink-0" />
                    <span>{t("filesExternalChangedNotice")}</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      class="glass-btn !py-0.5 !px-2 text-[11px]"
                      onClick={reloadExternalDiskChange}
                    >
                      {t("filesReloadFromDisk")}
                    </button>
                    <button
                      type="button"
                      class="glass-btn !py-0.5 !px-2 text-[11px]"
                      onClick={() => setExternalDiskChange(null)}
                    >
                      {t("filesDismiss")}
                    </button>
                  </div>
                </div>
              </Show>

              <Show when={editing() && externalDeleted()}>
                <div
                  class="flex shrink-0 items-center gap-1.5 border-b px-3 py-1.5 text-[11.5px]"
                  style={{
                    "border-color": "var(--divider)",
                    background: "var(--danger-soft)",
                    color: "var(--danger)",
                  }}
                >
                  <AlertTriangle size={13} class="shrink-0" />
                  <span>{t("filesExternalDeletedNotice")}</span>
                </div>
              </Show>

              {/* Content area */}
              <div class="min-h-0 flex-1 overflow-hidden p-2">
                <Show
                  when={!compareActive()}
                  fallback={
                    <Show
                      when={!loadingBranchDiff() || branchDiff() !== null}
                      fallback={
                        <div class="glass-content flex h-full items-center justify-center gap-2 rounded-xl text-[12px] text-[var(--text-muted)]">
                          <Loader2 size={15} class="animate-spin" />
                          <span>
                            {t("filesCompareLoading", { branch: compareBranch() ?? "" })}
                          </span>
                        </div>
                      }
                    >
                      <Show when={branchDiff()}>
                        {(res) => (
                          <div class="flex h-full flex-col gap-2 overflow-hidden">
                            <Show when={res().status === "only_in_current"}>
                              <div
                                class="flex shrink-0 items-center gap-2 rounded-xl border px-3 py-1.5 text-[11.5px]"
                                style={{
                                  "border-color": "var(--accent-soft)",
                                  background: "var(--accent-soft)",
                                  color: "var(--accent)",
                                }}
                              >
                                <Info size={13} class="shrink-0" />
                                <span>
                                  {t("filesCompareOnlyInCurrent", { branch: res().branchRev })}
                                </span>
                              </div>
                            </Show>

                            <Show when={res().status === "only_in_branch"}>
                              <div
                                class="flex shrink-0 items-center gap-2 rounded-xl border px-3 py-1.5 text-[11.5px]"
                                style={{
                                  "border-color": "var(--purple-soft)",
                                  background: "var(--purple-soft)",
                                  color: "var(--purple)",
                                }}
                              >
                                <Info size={13} class="shrink-0" />
                                <span>
                                  {t("filesCompareOnlyInBranch", {
                                    branch: res().branchRev,
                                    source:
                                      res().source === "head"
                                        ? t("filesCompareHead")
                                        : t("filesCompareWorkingTree"),
                                  })}
                                </span>
                              </div>
                            </Show>

                            <Show
                              when={
                                res().status !== "identical" &&
                                res().status !== "missing_both"
                              }
                              fallback={
                                <div class="glass-content flex flex-1 flex-col items-center justify-center gap-3 rounded-xl p-8 text-center">
                                  <Show
                                    when={res().status === "identical"}
                                    fallback={
                                      <>
                                        <Info
                                          size={30}
                                          class="opacity-55"
                                          style={{ color: "var(--warning)" }}
                                        />
                                        <div class="max-w-md text-[13px] font-medium">
                                          {t("filesCompareMissingBoth", {
                                            branch: res().branchRev,
                                          })}
                                        </div>
                                        <div class="mt-1 flex items-center gap-2">
                                          <button
                                            type="button"
                                            class="glass-btn glass-btn-primary text-[12px]"
                                            onClick={() => setCompareSource("workingTree")}
                                          >
                                            {t("filesCompareSwitchToWorktree")}
                                          </button>
                                          <button
                                            type="button"
                                            class="glass-btn text-[12px]"
                                            onClick={exitCompareMode}
                                          >
                                            {t("filesCompareBackToSource")}
                                          </button>
                                        </div>
                                      </>
                                    }
                                  >
                                    <CheckCircle2
                                      size={30}
                                      class="opacity-70"
                                      style={{ color: "var(--success)" }}
                                    />
                                    <div class="max-w-md text-[13px] font-medium">
                                      {t("filesCompareIdentical", {
                                        branch: res().branchRev,
                                      })}
                                    </div>
                                    <Show when={prefs().ignoreWhitespace}>
                                      <div class="max-w-md text-[11.5px] text-[var(--text-muted)]">
                                        {t("filesCompareIdenticalWsHint")}
                                      </div>
                                    </Show>
                                    <div class="mt-1 flex items-center gap-2">
                                      <button
                                        type="button"
                                        class="glass-btn text-[12px]"
                                        onClick={exitCompareMode}
                                      >
                                        {t("filesCompareBackToSource")}
                                      </button>
                                    </div>
                                  </Show>
                                </div>
                              }
                            >
                              <div class="min-h-0 flex-1 overflow-hidden">
                                <HunkDiffViewer
                                  diff={res().diff}
                                  contextSource={compareContextSource()}
                                  blameRev={compareBlameRev()}
                                  hideFileHistory
                                  maximized={diffMaximized()}
                                  onToggleMaximize={() => setDiffMaximized((v) => !v)}
                                />
                              </div>
                            </Show>
                          </div>
                        )}
                      </Show>
                    </Show>
                  }
                >
                <Show
                  when={!loadingFile()}
                  fallback={
                    <div class="flex h-full items-center justify-center gap-2 text-[12px] text-[var(--text-muted)]">
                      <Loader2 size={15} class="animate-spin" />
                      <span>{t("filesLoadingContent")}</span>
                    </div>
                  }
                >
                  <Show when={fileData()}>
                    {(data) => (
                      <Show
                        when={!data().isBinary}
                        fallback={
                          <div class="glass-content flex h-full flex-col items-center justify-center gap-3 rounded-xl p-8 text-center">
                            <FileCode2 size={32} class="opacity-40" />
                            <div class="text-[13px] font-medium">{t("filesBinaryNotice")}</div>
                            <div class="text-[11.5px] font-mono text-[var(--text-muted)]">
                              {curPath()} · {formatFileSize(data().size)}
                            </div>
                            <div class="mt-1 flex items-center gap-2">
                              <button
                                type="button"
                                class="glass-btn text-[12px]"
                                onClick={() => {
                                  const p = activeRepoPath();
                                  if (p) void ipc.revealInFileManager(p, curPath()).catch(handleError);
                                }}
                              >
                                <FolderOpen size={13} />
                                <span>{t("revealInFinder")}</span>
                              </button>
                              <Show when={hasComparableBranches()}>
                                <button
                                  type="button"
                                  class="glass-btn text-[12px]"
                                  onClick={toggleToolbarCompare}
                                >
                                  <GitCompareArrows size={13} />
                                  <span>{t("filesCompareBranch")}</span>
                                </button>
                              </Show>
                              <Show when={selectedEntry()?.tracked ?? true}>
                                <button
                                  type="button"
                                  class="glass-btn glass-btn-primary text-[12px]"
                                  onClick={() => setFileHistoryTarget({ filePath: curPath() })}
                                >
                                  <History size={13} />
                                  <span>{t("fileHistory")}</span>
                                </button>
                              </Show>
                            </div>
                          </div>
                        }
                      >
                        <Show
                          when={editing()}
                          fallback={
                            <div class="glass-content flex h-full flex-col overflow-hidden rounded-xl">
                              <Show when={viewerSearchOpen()}>
                                <div
                                  class="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2.5 py-1.5"
                                  style={{
                                    "border-color": "var(--divider)",
                                    background: "var(--glass-bg-subtle)",
                                  }}
                                >
                                  <div class="relative flex min-w-[200px] flex-1 max-w-[360px] items-center">
                                    <Search
                                      size={12}
                                      class="pointer-events-none absolute left-2 opacity-50"
                                    />
                                    <input
                                      ref={(el) => {
                                        viewerSearchInputRef = el;
                                      }}
                                      class={`glass-input w-full !py-1 !pl-7 text-[12px] ${
                                        viewerSearchQuery().length > 0 ? "!pr-6" : "!pr-2"
                                      } ${
                                        viewerSearchResult().invalidRegex
                                          ? "!border-[var(--danger)]"
                                          : ""
                                      }`}
                                      placeholder={t("filesFindPlaceholder")}
                                      autocomplete="off"
                                      autocapitalize="off"
                                      spellcheck={false}
                                      autocorrect="off"
                                      value={viewerSearchQuery()}
                                      onInput={(e) => setViewerSearchQuery(e.currentTarget.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          jumpToMatch(e.shiftKey ? -1 : 1);
                                        } else if (e.key === "Escape") {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          closeViewerSearch();
                                        }
                                      }}
                                    />
                                    <Show when={viewerSearchQuery().length > 0}>
                                      <button
                                        type="button"
                                        class="absolute right-1.5 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                                        title={t("clearSearch")}
                                        onClick={() => {
                                          setViewerSearchQuery("");
                                          viewerSearchInputRef?.focus();
                                        }}
                                      >
                                        <X size={11} />
                                      </button>
                                    </Show>
                                  </div>

                                  <div class="flex shrink-0 items-center gap-0.5">
                                    <button
                                      type="button"
                                      class={`glass-btn !p-1 ${
                                        viewerSearchCaseSensitive()
                                          ? "!border-[var(--accent)]"
                                          : ""
                                      }`}
                                      style={
                                        viewerSearchCaseSensitive()
                                          ? {
                                              background: "var(--accent-soft)",
                                              color: "var(--accent)",
                                            }
                                          : undefined
                                      }
                                      title={t("filesSearchCaseSensitive")}
                                      onClick={() => {
                                        setViewerSearchCaseSensitive((v) => !v);
                                        viewerSearchInputRef?.focus();
                                      }}
                                    >
                                      <CaseSensitive size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      class={`glass-btn !p-1 ${
                                        viewerSearchWholeWord()
                                          ? "!border-[var(--accent)]"
                                          : ""
                                      }`}
                                      style={
                                        viewerSearchWholeWord()
                                          ? {
                                              background: "var(--accent-soft)",
                                              color: "var(--accent)",
                                            }
                                          : undefined
                                      }
                                      title={t("filesSearchWholeWord")}
                                      onClick={() => {
                                        setViewerSearchWholeWord((v) => !v);
                                        viewerSearchInputRef?.focus();
                                      }}
                                    >
                                      <WholeWord size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      class={`glass-btn !p-1 ${
                                        viewerSearchRegex() ? "!border-[var(--accent)]" : ""
                                      }`}
                                      style={
                                        viewerSearchRegex()
                                          ? {
                                              background: "var(--accent-soft)",
                                              color: "var(--accent)",
                                            }
                                          : undefined
                                      }
                                      title={t("filesSearchRegex")}
                                      onClick={() => {
                                        setViewerSearchRegex((v) => !v);
                                        viewerSearchInputRef?.focus();
                                      }}
                                    >
                                      <Regex size={13} />
                                    </button>
                                  </div>

                                  <Show when={viewerSearchQuery().length > 0}>
                                    <span
                                      class="shrink-0 px-1 text-[11px] font-mono tabular-nums"
                                      style={{
                                        color: viewerSearchResult().invalidRegex
                                          ? "var(--danger)"
                                          : viewerSearchResult().matches.length === 0
                                          ? "var(--warning)"
                                          : "var(--text-muted)",
                                      }}
                                    >
                                      {viewerSearchResult().invalidRegex
                                        ? t("filesSearchInvalidRegex")
                                        : viewerSearchResult().matches.length === 0
                                        ? t("filesSearchNoResults")
                                        : `${(activeMatch()?.index ?? 0) + 1} / ${viewerSearchResult().matches.length}${viewerSearchResult().capped ? "+" : ""}`}
                                    </span>
                                  </Show>

                                  <div class="ml-auto flex shrink-0 items-center gap-0.5">
                                    <button
                                      type="button"
                                      class="glass-btn !p-1"
                                      disabled={viewerSearchResult().matches.length === 0}
                                      title={`${t("filesSearchPrev")} (Shift+Enter)`}
                                      onClick={() => jumpToMatch(-1)}
                                    >
                                      <ChevronUp size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      class="glass-btn !p-1"
                                      disabled={viewerSearchResult().matches.length === 0}
                                      title={`${t("filesSearchNext")} (Enter)`}
                                      onClick={() => jumpToMatch(1)}
                                    >
                                      <ChevronDown size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      class="glass-btn !p-1"
                                      title={`${t("close")} (Esc)`}
                                      onClick={closeViewerSearch}
                                    >
                                      <X size={13} />
                                    </button>
                                  </div>
                                </div>
                              </Show>
                              <div
                                ref={(el) => {
                                  viewerScrollRef = el;
                                }}
                                class="min-h-0 flex-1 overflow-auto font-mono select-text"
                                style={{ "font-size": `${prefs().fontSize}px` }}
                              >
                                <table class="w-full border-collapse">
                                  <tbody>
                                    <For each={contentLines()}>
                                      {(line, idx) => {
                                        const lineMatches = () =>
                                          viewerSearchResult().byLine.get(idx());
                                        const isActiveMatchLine = () =>
                                          activeMatch()?.lineIdx === idx();
                                        return (
                                          <tr
                                            class={
                                              isActiveMatchLine()
                                                ? "code-search-line-active"
                                                : "hover:bg-black/5 dark:hover:bg-white/5"
                                            }
                                          >
                                            <td
                                              class="w-12 border-r px-2 text-right opacity-45 select-none align-top"
                                              style={{ "border-color": "var(--divider)" }}
                                            >
                                              {idx() + 1}
                                            </td>
                                            <td class="whitespace-pre pl-3 pr-4 text-[var(--text-primary)]">
                                              <HighlightedLine
                                                tokens={highlightedLines()[idx()]}
                                                fallback={line}
                                                searchMatches={lineMatches()}
                                                activeSearchMatchIndex={
                                                  isActiveMatchLine()
                                                    ? activeMatch()?.index
                                                    : undefined
                                                }
                                              />
                                            </td>
                                          </tr>
                                        );
                                      }}
                                    </For>
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          }
                        >
                          <div class="glass-content flex h-full flex-col overflow-hidden rounded-xl">
                            <div class="min-h-0 flex-1 overflow-hidden">
                              <FileCodeEditor
                                ref={(handle) => {
                                  editorHandle = handle;
                                }}
                                filePath={curPath()}
                                initialContent={baselineContent()}
                                fontSize={prefs().fontSize}
                                wordWrap={wordWrap()}
                                onChange={(val) => setDraftContent(val)}
                                onSave={() => void saveFile()}
                                onCursorChange={(info) => setCursorInfo(info)}
                                onHistoryChange={(info) => setHistoryInfo(info)}
                              />
                            </div>
                            <div
                              class="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-1 text-[11px] font-mono text-[var(--text-muted)]"
                              style={{
                                "border-color": "var(--divider)",
                                background: "var(--glass-bg-subtle)",
                              }}
                            >
                              <div class="flex items-center gap-2.5">
                                <span>
                                  {t("filesCursorPos")
                                    .replace("{line}", String(cursorInfo().line))
                                    .replace("{col}", String(cursorInfo().col))}
                                </span>
                                <span class="opacity-40">·</span>
                                <span>
                                  {t("filesLines").replace("{count}", String(cursorInfo().lineCount))}
                                </span>
                                <span class="opacity-40">·</span>
                                <span>{lineEnding() === "\r\n" ? "CRLF" : "LF"}</span>
                                <span class="opacity-40">·</span>
                                <span>UTF-8</span>
                              </div>
                              <div class="flex items-center gap-2 font-sans">
                                <Show
                                  when={
                                    !isDirty() &&
                                    currentFileGitStatus() &&
                                    currentFileGitStatus() !== "conflicted"
                                  }
                                  fallback={
                                    <Show when={isDirty()}>
                                      <span class="text-[var(--warning)]">
                                        {t("filesSaveShortcutHint").replace("{mod}", MOD_KEY_LABEL)}
                                      </span>
                                    </Show>
                                  }
                                >
                                  <button
                                    type="button"
                                    class="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline cursor-pointer"
                                    title={t("filesGoToChangesHint")}
                                    onClick={() => openFileInChanges(curPath())}
                                  >
                                    <span>{t("filesGoToChanges")}</span>
                                    <ArrowRight size={11.5} />
                                  </button>
                                </Show>
                              </div>
                            </div>
                          </div>
                        </Show>
                      </Show>
                    )}
                  </Show>
                </Show>
                </Show>
              </div>
            </>
          )}
        </Show>
      </div>

      <ContextMenu
        open={fileMenu() !== null}
        x={fileMenu()?.x ?? 0}
        y={fileMenu()?.y ?? 0}
        header={fileMenuHeader()}
        items={buildFileMenuItems()}
        onClose={() => setFileMenu(null)}
      />
    </div>
  );
}

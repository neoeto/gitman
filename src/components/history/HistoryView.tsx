import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { createVirtualizer } from "@tanstack/solid-virtual";
import { save } from "@tauri-apps/plugin-dialog";
import {
  Copy,
  FileDown,
  FileSearch,
  FileUp,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  GitMerge,
  History,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  PanelBottomClose,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  X,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { formatRelativeTime, getGraphColor } from "@/lib/langLoader";
import type {
  CommitComparison,
  CommitDetail,
  CompareFileChange,
  CompareMode,
  GraphRow,
  HistorySearchMode,
  ParsedDiff,
  RewordCommitResult,
  SquashCommitsResult,
} from "@/lib/types";
import {
  activeRepoPath,
  activeView,
  bisectState,
  compareRequest,
  diffMaximized,
  fetchActiveRepo,
  handleError,
  historyAuthor,
  historyFileFilter,
  historyHasMore,
  historyLoading,
  historyRows,
  historyScope,
  historySearch,
  historySearchMode,
  loadHistory,
  notify,
  openCompareWithRemote,
  prefs,
  pullActiveRepo,
  pushActiveRepo,
  refreshAllActiveRepo,
  repoStatus,
  setActiveView,
  setBisectState,
  setBlameTarget,
  setCompareRequest,
  setDiffMaximized,
  setFileHistoryTarget,
  setHistoryAuthor,
  setHistoryFileFilter,
  setHistoryScope,
  setHistorySearch,
  setHistorySearchMode,
  setRebaseModalOnto,
  t,
} from "@/stores/appStore";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";
import { CommitCompareBar } from "@/components/history/CommitCompareBar";
import { CommitComparePanel } from "@/components/history/CommitComparePanel";
import {
  CommitContextMenu,
  type CommitContextMenuState,
} from "@/components/history/CommitContextMenu";
import { EditCommitMessageModal } from "@/components/history/EditCommitMessageModal";
import { SquashCommitsModal } from "@/components/history/SquashCommitsModal";
import { CreateTagModal, type CreateTagTarget } from "@/components/history/CreateTagModal";
import { ApplyPatchModal } from "@/components/history/ApplyPatchModal";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import { GlassSelect, type GlassSelectOption } from "@/components/common/GlassSelect";
import {
  ContextMenu,
  type ContextMenuEntry,
  preventContextMenuSelection,
} from "@/components/common/ContextMenu";
import { confirmDialog, promptDialog, resetDialog } from "@/stores/dialogStore";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

const ROW_H = 30;
const LANE_W = 14;
const GRAPH_PAD = 10;

function GraphCellCanvas(props: { row: GraphRow }) {
  let canvasRef: HTMLCanvasElement | undefined;

  const draw = () => {
    const canvas = canvasRef;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(46, (props.row.maxLanes + 1) * LANE_W + GRAPH_PAD);
    const backingW = Math.floor(width * dpr);
    const backingH = Math.floor(ROW_H * dpr);
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${ROW_H}px`;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, ROW_H);

    const midY = ROW_H / 2;
    const lx = (lane: number) => GRAPH_PAD + lane * LANE_W;

    ctx.lineCap = "round";
    ctx.lineWidth = 2;

    for (const edge of props.row.edges) {
      ctx.strokeStyle = getGraphColor(edge.colorIdx);
      ctx.beginPath();
      const x1 = lx(edge.fromLane);
      const x2 = lx(edge.toLane);

      if (edge.kind === "pass") {
        ctx.moveTo(x1, 0);
        ctx.lineTo(x1, ROW_H);
      } else if (edge.kind === "branch_out") {
        ctx.moveTo(x1, 0);
        ctx.bezierCurveTo(x1, midY * 0.65, x2, midY * 0.45, x2, midY);
      } else if (edge.kind === "to_parent") {
        ctx.moveTo(x1, midY);
        ctx.lineTo(x2, ROW_H);
      } else if (edge.kind === "merge_in") {
        ctx.moveTo(x1, midY);
        ctx.bezierCurveTo(x1, midY + (ROW_H - midY) * 0.55, x2, midY + 2, x2, ROW_H);
      }
      ctx.stroke();
    }

    // Commit node circle
    const cx = lx(props.row.lane);
    const col = getGraphColor(props.row.colorIdx);
    ctx.beginPath();
    ctx.arc(cx, midY, props.row.isMerge ? 4.8 : 3.8, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    if (props.row.isMerge) {
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }
  };

  createEffect(draw);

  return <canvas ref={canvasRef} class="shrink-0 block" />;
}

export function HistoryView() {
  let scrollRef: HTMLDivElement | undefined;
  let splitAreaRef: HTMLDivElement | undefined;
  let detailRowRef: HTMLDivElement | undefined;
  let metaCardRef: HTMLDivElement | undefined;
  let commitInfoRef: HTMLDivElement | undefined;
  let startDetailRatio = layout.historyDetailRatio;
  let startSplitHeight = 600;
  let startMetaWidth = layout.historyMetaWidth;
  let startCommitInfoHeight = 120;
  let virtualMeasureRaf = 0;

  const [selectedOid, setSelectedOid] = createSignal<string | null>(null);
  const [detail, setDetail] = createSignal<CommitDetail | null>(null);
  const [detailCollapsed, setDetailCollapsed] = createSignal(false);
  const [selectedFile, setSelectedFile] = createSignal<string | null>(null);
  const [fileDiff, setFileDiff] = createSignal<ParsedDiff | null>(null);
  const [debounceTimer, setDebounceTimer] = createSignal<number | undefined>(undefined);

  // Two-commit comparison state
  const [compareBarOpen, setCompareBarOpen] = createSignal(false);
  const [compareBaseInput, setCompareBaseInput] = createSignal("");
  const [compareTargetInput, setCompareTargetInput] = createSignal("");
  const [compareMode, setCompareMode] = createSignal<CompareMode>("two-dot");
  const [comparison, setComparison] = createSignal<CommitComparison | null>(null);
  const [compareLoading, setCompareLoading] = createSignal(false);
  const [compareFetching, setCompareFetching] = createSignal(false);
  const [compareTab, setCompareTab] = createSignal<"files" | "commits">("files");
  const [compareSelectedFile, setCompareSelectedFile] = createSignal<CompareFileChange | null>(null);
  const [compareFileDiff, setCompareFileDiff] = createSignal<ParsedDiff | null>(null);

  // Right-click context menu, multi-select & modals state
  const [selectedOids, setSelectedOids] = createSignal<Set<string>>(new Set());
  const [selectionAnchorOid, setSelectionAnchorOid] = createSignal<string | null>(null);
  const [contextMenu, setContextMenu] = createSignal<CommitContextMenuState | null>(null);
  const [commitFileMenu, setCommitFileMenu] = createSignal<{
    path: string;
    status: string;
    oid: string;
    x: number;
    y: number;
  } | null>(null);
  const [editCommitOid, setEditCommitOid] = createSignal<string | null>(null);
  const [squashRows, setSquashRows] = createSignal<GraphRow[] | null>(null);
  const [createTagTarget, setCreateTagTarget] = createSignal<CreateTagTarget | null>(null);
  const [applyPatchOpen, setApplyPatchOpen] = createSignal(false);

  /** Selected rows ordered oldest-first (matching bottom-to-top chronological graph order) */
  const selectedRowsOldestFirst = createMemo<GraphRow[]>(() => {
    const set = selectedOids();
    if (set.size === 0) return [];
    const matched = historyRows().filter((r) => set.has(r.oid));
    return matched.reverse();
  });

  const isMultiSelectActive = () => selectedRowsOldestFirst().length >= 2;

  const clearMultiSelect = () => {
    if (selectedOids().size > 0) {
      setSelectedOids(new Set<string>());
      scheduleVirtualMeasure();
    }
  };

  let singleCommitSeq = 0;
  let singleDiffSeq = 0;
  let compareSeq = 0;
  let compareDiffSeq = 0;

  const isCompareActive = () => comparison() !== null || compareLoading();
  const isDetailVisible = () => detail() !== null && !detailCollapsed();
  const isHistoryPaneMaximized = () =>
    diffMaximized() && (isCompareActive() || isDetailVisible());

  const hideCommitDetail = () => {
    setCommitFileMenu(null);
    setDetailCollapsed(true);
    setDiffMaximized(false);
    scheduleVirtualMeasure();
  };

  const toggleHistoryPaneMaximize = () => {
    setDiffMaximized((v) => !v);
    scheduleVirtualMeasure();
  };

  const rowVirtualizer = createVirtualizer({
    get count() {
      return historyRows().length;
    },
    getScrollElement: () => scrollRef ?? null,
    estimateSize: () => ROW_H,
    overscan: 12,
  });

  onCleanup(() => {
    const id = debounceTimer();
    if (id) clearTimeout(id);
    if (virtualMeasureRaf) cancelAnimationFrame(virtualMeasureRaf);
  });

  const scheduleVirtualMeasure = () => {
    if (virtualMeasureRaf) return;
    virtualMeasureRaf = requestAnimationFrame(() => {
      virtualMeasureRaf = 0;
      rowVirtualizer.measure();
    });
  };

  const clampDetailRatio = (next: number) => {
    const totalH = Math.max(320, splitAreaRef?.clientHeight ?? window.innerHeight);
    const minRatio = Math.max(LAYOUT_LIMITS.historyDetailRatio.min, 160 / totalH);
    const maxRatio = Math.min(
      LAYOUT_LIMITS.historyDetailRatio.max,
      Math.max(minRatio, (totalH - 148) / totalH)
    );
    return clampNumber(next, minRatio, maxRatio);
  };

  const clampMetaWidth = (next: number) => {
    const totalW = detailRowRef?.clientWidth ?? window.innerWidth;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.historyMetaWidth.max,
      Math.max(LAYOUT_LIMITS.historyMetaWidth.min, totalW - 320)
    );
    return Math.round(clampNumber(next, LAYOUT_LIMITS.historyMetaWidth.min, dynamicMax));
  };

  const clampCommitInfoHeight = (next: number) => {
    const cardH = metaCardRef?.clientHeight ?? 320;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.historyCommitInfoHeight.max,
      Math.max(LAYOUT_LIMITS.historyCommitInfoHeight.min, cardH - 88)
    );
    return Math.round(
      clampNumber(next, LAYOUT_LIMITS.historyCommitInfoHeight.min, dynamicMax)
    );
  };

  const triggerReload = (immediate = false) => {
    const prev = debounceTimer();
    if (prev) clearTimeout(prev);
    if (immediate) {
      setDebounceTimer(undefined);
      void loadHistory(true);
      return;
    }
    const delay = historySearchMode() === "message" ? 180 : 280;
    setDebounceTimer(window.setTimeout(() => void loadHistory(true), delay));
  };

  const hasActiveFilters = () =>
    historySearch().trim().length > 0 ||
    historyAuthor().trim().length > 0 ||
    historyFileFilter().trim().length > 0;

  const clearAllFilters = () => {
    setHistorySearch("");
    setHistoryAuthor("");
    setHistoryFileFilter("");
    setHistorySearchMode("message");
    triggerReload(true);
  };

  const searchPlaceholderText = () => {
    switch (historySearchMode()) {
      case "pickaxe":
        return t("searchPickaxePlaceholder");
      case "diff":
        return t("searchDiffPlaceholder");
      default:
        return t("searchPlaceholder");
    }
  };

  const searchModes: { id: HistorySearchMode; label: () => string; hint: () => string }[] = [
    { id: "message", label: () => t("searchModeMessage"), hint: () => t("searchModeMessageHint") },
    { id: "pickaxe", label: () => t("searchModePickaxe"), hint: () => t("searchModePickaxeHint") },
    { id: "diff", label: () => t("searchModeDiff"), hint: () => t("searchModeDiffHint") },
  ];

  onMount(() => {
    if (historyRows().length === 0 || historyScope() !== "all") {
      void loadHistory(true);
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        activeView() !== "history" ||
        contextMenu() ||
        commitFileMenu() ||
        editCommitOid() ||
        squashRows() ||
        createTagTarget() ||
        applyPatchOpen()
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (isMultiSelectActive()) {
        clearMultiSelect();
      } else if (isHistoryPaneMaximized()) {
        setDiffMaximized(false);
        scheduleVirtualMeasure();
      } else if (!isCompareActive() && isDetailVisible()) {
        hideCommitDetail();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });

  createEffect(
    on(
      activeView,
      (v) => {
        if (v === "history") {
          requestAnimationFrame(() => rowVirtualizer.measure());
        }
      },
      { defer: true }
    )
  );

  createEffect(
    on(
      diffMaximized,
      () => {
        scheduleVirtualMeasure();
      },
      { defer: true }
    )
  );

  createEffect(
    on(
      historyScope,
      () => {
        void loadHistory(true);
      },
      { defer: true }
    )
  );

  createEffect(
    on(
      activeRepoPath,
      () => {
        singleCommitSeq++;
        singleDiffSeq++;
        compareSeq++;
        compareDiffSeq++;
        setSelectedOid(null);
        setDetail(null);
        setDetailCollapsed(false);
        setSelectedFile(null);
        setFileDiff(null);
        setCompareBarOpen(false);
        setCompareBaseInput("");
        setCompareTargetInput("");
        setComparison(null);
        setCompareLoading(false);
        setCompareFetching(false);
        setCompareTab("files");
        setDiffMaximized(false);
        setCompareSelectedFile(null);
        setCompareFileDiff(null);
        setCompareRequest(null);
        setContextMenu(null);
        setCommitFileMenu(null);
        setEditCommitOid(null);
        setSelectedOids(new Set<string>());
        setSelectionAnchorOid(null);
        setSquashRows(null);
        setCreateTagTarget(null);
        setApplyPatchOpen(false);
      },
      { defer: true }
    )
  );

  const openCompareFile = async (comp: CommitComparison, file: CompareFileChange) => {
    const p = activeRepoPath();
    if (!p) return;
    setCompareSelectedFile(file);
    const seq = ++compareDiffSeq;
    try {
      const fd = await ipc.getCompareFileDiff(
        p,
        comp.base.oid,
        comp.target.oid,
        file.path,
        file.origPath,
        comp.mode,
        prefs().ignoreWhitespace,
        3
      );
      if (seq === compareDiffSeq) {
        setCompareFileDiff(fd);
      }
    } catch (err) {
      if (seq === compareDiffSeq) handleError(err);
    }
  };

  const runComparison = async (
    baseRev: string,
    targetRev: string,
    mode: CompareMode = compareMode()
  ) => {
    const p = activeRepoPath();
    const b = baseRev.trim();
    const tg = targetRev.trim();
    if (!p || !b || !tg) return;

    setCompareBarOpen(true);
    setCompareBaseInput(b);
    setCompareTargetInput(tg);
    setCompareLoading(true);
    setCompareSelectedFile(null);
    setCompareFileDiff(null);
    const seq = ++compareSeq;
    compareDiffSeq++;
    scheduleVirtualMeasure();

    try {
      const res = await ipc.compareCommits(p, b, tg, mode);
      if (seq !== compareSeq) return;
      setComparison(res);
      scheduleVirtualMeasure();
      if (res.files.length > 0) {
        void openCompareFile(res, res.files[0]);
      }
    } catch (err) {
      if (seq === compareSeq) {
        handleError(err);
      }
    } finally {
      if (seq === compareSeq) {
        setCompareLoading(false);
      }
    }
  };

  const exitCompare = () => {
    compareSeq++;
    compareDiffSeq++;
    setCompareBarOpen(false);
    setCompareBaseInput("");
    setCompareTargetInput("");
    setComparison(null);
    setCompareLoading(false);
    setCompareTab("files");
    setDiffMaximized(false);
    setCompareSelectedFile(null);
    setCompareFileDiff(null);
    scheduleVirtualMeasure();
  };

  const isComparingCurrentUpstream = () => {
    const st = repoStatus();
    if (!st?.branch || !st?.upstream) return false;
    const base = compareBaseInput().trim();
    const target = compareTargetInput().trim();
    return base === st.upstream && (target === st.branch || target === "HEAD");
  };

  const handleCompareFetchRefresh = async () => {
    setCompareFetching(true);
    try {
      await fetchActiveRepo();
      const b = compareBaseInput().trim();
      const tg = compareTargetInput().trim();
      if (b && tg) {
        await runComparison(b, tg, compareMode());
      }
    } finally {
      setCompareFetching(false);
    }
  };

  const handleCompareSync = async (action: "pull" | "push") => {
    if (action === "pull") {
      await pullActiveRepo();
    } else {
      await pushActiveRepo();
    }
    const b = compareBaseInput().trim();
    const tg = compareTargetInput().trim();
    if (b && tg) {
      await runComparison(b, tg, compareMode());
    }
  };

  const startCompareFromCommit = (oid: string) => {
    compareSeq++;
    compareDiffSeq++;
    setCompareBarOpen(true);
    setCompareBaseInput(oid);
    setCompareTargetInput("");
    setComparison(null);
    setCompareLoading(false);
    setCompareSelectedFile(null);
    setCompareFileDiff(null);
    scheduleVirtualMeasure();
  };

  const swapCompare = () => {
    const b = compareBaseInput();
    const tg = compareTargetInput();
    setCompareBaseInput(tg);
    setCompareTargetInput(b);
    if (b.trim() && tg.trim()) {
      void runComparison(tg, b, compareMode());
    }
  };

  const handleCompareModeChange = (nextMode: CompareMode) => {
    if (nextMode === compareMode()) return;
    setCompareMode(nextMode);
    const b = compareBaseInput().trim();
    const tg = compareTargetInput().trim();
    if (b && tg && (comparison() || compareLoading())) {
      void runComparison(b, tg, nextMode);
    }
  };

  const selectCommit = async (oid: string) => {
    if (detailCollapsed() && selectedOid() === oid && detail()?.oid === oid) {
      setDetailCollapsed(false);
      scheduleVirtualMeasure();
      return;
    }
    setDetailCollapsed(false);
    setSelectedOid(oid);
    setSelectedFile(null);
    setFileDiff(null);
    const p = activeRepoPath();
    if (!p) return;
    const seq = ++singleCommitSeq;
    singleDiffSeq++;
    try {
      const d = await ipc.getCommitInfo(p, oid);
      if (seq !== singleCommitSeq) return;
      setDetail(d);
      scheduleVirtualMeasure();
      if (d.files.length > 0) {
        setSelectedFile(d.files[0].path);
        const diffSeq = ++singleDiffSeq;
        const fd = await ipc.getCommitFileDiff(
          p,
          oid,
          d.files[0].path,
          prefs().ignoreWhitespace,
          3
        );
        if (diffSeq === singleDiffSeq) {
          setFileDiff(fd);
        }
      }
    } catch (err) {
      if (seq === singleCommitSeq) handleError(err);
    }
  };

  const openCommitFile = async (path: string) => {
    const p = activeRepoPath();
    const oid = selectedOid();
    if (!p || !oid) return;
    setSelectedFile(path);
    const seq = ++singleDiffSeq;
    try {
      const fd = await ipc.getCommitFileDiff(p, oid, path, prefs().ignoreWhitespace, 3);
      if (seq === singleDiffSeq) {
        setFileDiff(fd);
      }
    } catch (err) {
      if (seq === singleDiffSeq) handleError(err);
    }
  };

  // Consume external compare requests from Sidebar, StatusBar, or CommandPalette
  createEffect(
    on(compareRequest, (req) => {
      if (!req) return;
      setCompareRequest(null);
      setCompareBarOpen(true);
      if (req.mode) {
        setCompareMode(req.mode);
      }
      setCompareTab(req.initialTab ?? "files");
      if (req.maximize !== undefined) {
        setDiffMaximized(req.maximize);
      }
      if (req.baseRev && req.targetRev) {
        void runComparison(req.baseRev, req.targetRev, req.mode ?? compareMode());
      } else {
        setComparison(null);
        setCompareSelectedFile(null);
        setCompareFileDiff(null);
        setCompareBaseInput(req.baseRev ?? "");
        setCompareTargetInput(req.targetRev ?? "");
      }
    })
  );

  // Re-fetch current diff immediately when Ignore Whitespace preference toggles
  createEffect(
    on(
      () => prefs().ignoreWhitespace,
      () => {
        const comp = comparison();
        const cFile = compareSelectedFile();
        if (comp && cFile) {
          void openCompareFile(comp, cFile);
          return;
        }
        const oid = selectedOid();
        const sFile = selectedFile();
        if (oid && sFile) {
          void openCommitFile(sFile);
        }
      },
      { defer: true }
    )
  );

  const handleRowClick = (row: GraphRow, e: MouseEvent) => {
    // Shift + Click: contiguous multi-select range
    if (e.shiftKey) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      const rows = historyRows();
      const anchor = selectionAnchorOid() ?? selectedOid() ?? row.oid;
      const anchorIdx = rows.findIndex((x) => x.oid === anchor);
      const targetIdx = rows.findIndex((x) => x.oid === row.oid);
      if (anchorIdx !== -1 && targetIdx !== -1) {
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        const next = new Set<string>();
        for (let i = start; i <= end; i++) {
          next.add(rows[i].oid);
        }
        if (isCompareActive()) exitCompare();
        setSelectedOids(next);
        setSelectionAnchorOid(anchor);
        scheduleVirtualMeasure();
        if (next.size === 1) {
          void selectCommit(row.oid);
        }
        return;
      }
    }

    // Alt/Option + Click: toggle individual commit in/out of multi-select
    if (e.altKey) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      const next = new Set<string>(selectedOids());
      if (next.size === 0 && selectedOid() && selectedOid() !== row.oid) {
        next.add(selectedOid()!);
      }
      if (next.has(row.oid)) {
        next.delete(row.oid);
      } else {
        next.add(row.oid);
      }
      if (isCompareActive()) exitCompare();
      setSelectedOids(next);
      setSelectionAnchorOid(row.oid);
      scheduleVirtualMeasure();
      return;
    }

    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      clearMultiSelect();
      const comp = comparison();
      const anchor =
        comp?.base.oid ??
        (compareBarOpen() && compareBaseInput().trim() ? compareBaseInput().trim() : null) ??
        selectedOid();

      if (!anchor) {
        startCompareFromCommit(row.oid);
        return;
      }
      if (anchor === row.oid) {
        if (comp) {
          const remaining = comp.target.oid;
          exitCompare();
          void selectCommit(remaining);
        }
        return;
      }

      // Auto-order older commit -> newer commit based on graph row order
      const rows = historyRows();
      const anchorIdx = rows.findIndex((x) => x.oid === anchor);
      const rowIdx = rows.findIndex((x) => x.oid === row.oid);
      let base = anchor;
      let target = row.oid;
      if (anchorIdx !== -1 && rowIdx !== -1 && anchorIdx < rowIdx) {
        base = row.oid;
        target = anchor;
      }
      void runComparison(base, target);
      return;
    }

    // Two-step flow: base already picked, clicking any row sets target & runs comparison
    if (
      compareBarOpen() &&
      compareBaseInput().trim() &&
      !compareTargetInput().trim() &&
      !comparison()
    ) {
      clearMultiSelect();
      void runComparison(compareBaseInput(), row.oid);
      return;
    }

    clearMultiSelect();
    setSelectionAnchorOid(row.oid);
    if (isCompareActive()) {
      exitCompare();
    }
    void selectCommit(row.oid);
  };

  const handleRowContextMenu = (row: GraphRow, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.getSelection()?.removeAllRanges();
    const multi = selectedOids().has(row.oid) ? selectedRowsOldestFirst() : [];
    setContextMenu({
      row,
      selectedRows: multi.length >= 2 ? multi : [],
      x: e.clientX,
      y: e.clientY,
    });
  };

  const handleCreateBranchAt = async (oid: string, summary?: string) => {
    const p = activeRepoPath();
    if (!p) return;
    const name = await promptDialog({
      title: t("newBranchDialogTitle"),
      detail: summary ? `${oid.slice(0, 7)} · ${summary}` : oid.slice(0, 10),
      label: t("newBranchNameLabel"),
      placeholder: t("newBranchNamePlaceholder"),
      confirmLabel: t("createBranch"),
    });
    if (!name?.trim()) return;
    try {
      await ipc.createBranch(p, name.trim(), oid, true);
      notify("success", `${t("createBranch")}: ${name.trim()}`);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleCherryPickCommit = async (oid: string) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const msg = await ipc.cherryPick(p, [oid], false, true);
      notify("info", msg || t("cherryPickDone"));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleRevertCommit = async (oid: string) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const msg = await ipc.revertCommit(p, oid, false);
      notify("info", msg || t("revertedToast"));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleResetToCommit = async (oid: string, summary?: string) => {
    const p = activeRepoPath();
    if (!p) return;
    const mode = await resetDialog({
      targetLabel: oid.slice(0, 7),
      targetSummary: summary,
      defaultMode: "mixed",
    });
    if (!mode) return;
    try {
      await ipc.resetTo(p, oid, mode);
      notify("success", t("resetDoneToast", { mode, oid: oid.slice(0, 7) }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleCopyCommitMessage = async (row: GraphRow) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const info = await ipc.getCommitInfo(p, row.oid);
      const full = info.body ? `${info.summary}\n\n${info.body}` : info.summary;
      await navigator.clipboard.writeText(full);
      notify("info", t("copiedMessageToast", { oid: row.shortOid }));
    } catch {
      await navigator.clipboard.writeText(row.summary);
      notify("info", t("copiedMessageToast", { oid: row.shortOid }));
    }
  };

  const handleCommitReworded = async (result: RewordCommitResult) => {
    await refreshAllActiveRepo();
    if (result.rewrittenCount > 0 && !isCompareActive()) {
      await selectCommit(result.newOid);
    }
  };

  const handleBatchCherryPick = async (rows: GraphRow[]) => {
    const p = activeRepoPath();
    if (!p || rows.length === 0) return;
    try {
      const msg = await ipc.cherryPick(
        p,
        rows.map((r) => r.oid),
        false,
        true
      );
      clearMultiSelect();
      notify("info", msg || t("cherryPickBatchDone", { count: rows.length }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleDropCommits = async (rows: GraphRow[]) => {
    const p = activeRepoPath();
    if (!p || rows.length === 0) return;
    const preview = rows
      .slice(0, 5)
      .map((r) => `${r.shortOid} ${r.summary}`)
      .join("\n");
    const detail = rows.length > 5 ? `${preview}\n... (+${rows.length - 5})` : preview;

    const ok = await confirmDialog({
      title: t("dropCommitConfirmTitle"),
      description: t("dropCommitConfirmDesc").replace("{count}", String(rows.length)),
      detail,
      warning: t("dropCommitConfirmWarning"),
      confirmLabel: t("dropCommitConfirmAction"),
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await ipc.dropCommits(
        p,
        rows.map((r) => r.oid)
      );
      clearMultiSelect();
      await refreshAllActiveRepo();
      if (res.hadConflict) {
        notify("warning", t("dropCommitsConflict"));
        setActiveView("conflict");
      } else {
        notify("success", t("dropCommitsDone").replace("{count}", String(res.droppedCount)));
      }
    } catch (err) {
      handleError(err);
    }
  };

  const handleExportPatch = async (rows: GraphRow[]) => {
    const p = activeRepoPath();
    if (!p || rows.length === 0) return;
    const defaultName =
      rows.length === 1 ? `${rows[0].shortOid}.patch` : `commits-${rows.length}.patch`;
    const targetPath = await save({
      defaultPath: defaultName,
      filters: [{ name: t("patchFilterName"), extensions: ["patch", "diff"] }],
    });
    if (typeof targetPath !== "string" || !targetPath.trim()) return;
    try {
      const count = await ipc.exportPatch(
        p,
        rows.map((r) => r.oid),
        targetPath
      );
      notify("success", t("exportPatchDone").replace("{count}", String(count)));
    } catch (err) {
      handleError(err);
    }
  };

  const handleCommitsSquashed = async (result: SquashCommitsResult) => {
    clearMultiSelect();
    await refreshAllActiveRepo();
    if (!isCompareActive()) {
      await selectCommit(result.newOid);
    }
  };

  const handleBisectMark = async (row: GraphRow, action: "good" | "bad" | "skip") => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const res = await ipc.bisectAction(p, action, row.oid);
      setBisectState(res.state);
      if (res.state.culpritOid) {
        notify(
          "success",
          `${t("bisectCulpritFound")}: ${res.state.culpritOid.slice(0, 7)} ${
            res.state.culpritSummary ?? ""
          }`.trim()
        );
      } else if (res.output) {
        notify("info", res.output.split("\n")[0]);
      }
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const bisectBadgeForOid = (oid: string): { label: string; bg: string; color: string } | null => {
    const bs = bisectState();
    if (!bs.active) return null;
    if (bs.culpritOid === oid) {
      return { label: t("badgeCulprit"), bg: "var(--danger)", color: "#fff" };
    }
    if (bs.badOid === oid) {
      return { label: t("badgeBad"), bg: "var(--danger-soft)", color: "var(--danger)" };
    }
    if (bs.goodOids.includes(oid)) {
      return { label: t("badgeGood"), bg: "var(--success-soft)", color: "var(--success)" };
    }
    if (bs.skipOids.includes(oid)) {
      return { label: t("badgeSkip"), bg: "var(--warning-soft)", color: "var(--warning)" };
    }
    return null;
  };

  const joinFullPath = (repoPath: string, relPath: string) => {
    const sep = repoPath.includes("\\") ? "\\" : "/";
    const base = repoPath.replace(/[\\/]+$/, "");
    const rel = relPath.replace(/^[/\\]+/, "").replace(/[\\/]/g, sep);
    return `${base}${sep}${rel}`;
  };

  const buildCommitFileMenuItems = (): ContextMenuEntry[] => {
    const m = commitFileMenu();
    const rp = activeRepoPath();
    if (!m || !rp) return [];
    return [
      {
        kind: "item",
        label: t("fileHistory"),
        icon: <History size={13} style={{ color: "var(--accent)" }} />,
        accent: true,
        onSelect: () => {
          setFileHistoryTarget({ filePath: m.path, initialOid: m.oid });
        },
      },
      {
        kind: "item",
        label: t("blame"),
        icon: <FileSearch size={13} class="opacity-75" />,
        onSelect: () => setBlameTarget({ filePath: m.path, rev: m.oid }),
      },
      { kind: "separator" },
      {
        kind: "item",
        label: t("revealInFinder"),
        icon: <FolderOpen size={13} class="opacity-75" />,
        onSelect: () => void ipc.revealInFileManager(rp, m.path).catch(handleError),
      },
      {
        kind: "item",
        label: t("copyRelativePath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          void navigator.clipboard.writeText(m.path);
          notify("info", `${t("copiedToClipboard")}: ${m.path}`);
        },
      },
      {
        kind: "item",
        label: t("copyFullPath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          const full = joinFullPath(rp, m.path);
          void navigator.clipboard.writeText(full);
          notify("info", `${t("copiedToClipboard")}: ${full}`);
        },
      },
    ];
  };

  const isRowCompareBase = (oid: string) => {
    const comp = comparison();
    if (comp) return comp.base.oid === oid;
    return compareBarOpen() && compareBaseInput().trim() === oid;
  };

  const isRowCompareTarget = (oid: string) => {
    const comp = comparison();
    if (comp) return comp.target.oid === oid;
    return compareBarOpen() && compareTargetInput().trim() === oid;
  };

  const badgeStyle = (kind: string) => {
    switch (kind) {
      case "head":
        return { background: "var(--accent)", color: "#fff" };
      case "local":
        return { background: "var(--accent-soft)", color: "var(--accent)" };
      case "remote":
        return { background: "var(--purple-soft)", color: "var(--purple)" };
      case "tag":
        return { background: "var(--warning-soft)", color: "var(--warning)" };
      case "worktree":
        return { background: "var(--success-soft)", color: "var(--success)" };
      default:
        return { background: "var(--glass-pill-bg)", color: "var(--text-secondary)" };
    }
  };

  return (
    <div class="flex h-full flex-col overflow-hidden">
      {/* Search & Filter Toolbar */}
      <Show when={!isHistoryPaneMaximized()}>
      <div class="glass-content mb-2 flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-2">
        {/* Search Mode Switcher: Message / Pickaxe -S / Diff Regex -G */}
        <div
          class="flex shrink-0 items-center rounded-lg p-0.5"
          style={{
            background: "var(--glass-bg-subtle)",
            border: "1px solid var(--divider)",
          }}
        >
          <For each={searchModes}>
            {(m) => {
              const active = () => historySearchMode() === m.id;
              return (
                <button
                  type="button"
                  class="rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer"
                  style={
                    active()
                      ? {
                          background: m.id === "message" ? "var(--accent-soft)" : "var(--purple-soft)",
                          color: m.id === "message" ? "var(--accent)" : "var(--purple)",
                        }
                      : { color: "var(--text-muted)" }
                  }
                  title={m.hint()}
                  onClick={() => {
                    if (historySearchMode() === m.id) return;
                    setHistorySearchMode(m.id);
                    if (historySearch().trim()) {
                      triggerReload(true);
                    }
                  }}
                >
                  {m.label()}
                </button>
              );
            }}
          </For>
        </div>

        <div class="relative flex flex-1 min-w-[140px] items-center">
          <Show
            when={historyLoading()}
            fallback={<Search size={13} class="pointer-events-none absolute left-2.5 opacity-55" />}
          >
            <Loader2
              size={13}
              class="pointer-events-none absolute left-2.5 animate-spin"
              style={{ color: "var(--accent)" }}
            />
          </Show>
          <input
            class={`glass-input w-full !py-1 !pl-8 text-[12px] ${
              historySearch() ? "!pr-7" : ""
            } ${historySearchMode() !== "message" ? "font-mono" : ""}`}
            placeholder={searchPlaceholderText()}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            autocorrect="off"
            value={historySearch()}
            onInput={(e) => {
              setHistorySearch(e.currentTarget.value);
              triggerReload();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                triggerReload(true);
              }
            }}
          />
          <Show when={historySearch()}>
            <button
              type="button"
              class="absolute right-1.5 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
              title={t("clearFilters")}
              onClick={() => {
                setHistorySearch("");
                triggerReload(true);
              }}
            >
              <X size={12} />
            </button>
          </Show>
        </div>
        <input
          class="glass-input w-28 xl:w-32 !py-1 text-[12px]"
          placeholder={t("filterAuthorPlaceholder")}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          autocorrect="off"
          value={historyAuthor()}
          onInput={(e) => {
            setHistoryAuthor(e.currentTarget.value);
            triggerReload();
          }}
        />
        <input
          class="glass-input w-32 xl:w-36 !py-1 text-[12px]"
          placeholder={t("filterFilePathPlaceholder")}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          autocorrect="off"
          value={historyFileFilter()}
          onInput={(e) => {
            setHistoryFileFilter(e.currentTarget.value);
            triggerReload();
          }}
        />
        <GlassSelect
          size="sm"
          class="shrink-0 min-w-[96px]"
          align="right"
          minMenuWidth={136}
          value={historyScope() === "all" || historyScope() === "head" ? historyScope() : "branch"}
          options={(() => {
            const opts: GlassSelectOption[] = [
              { value: "all", label: t("filterAllRefs") },
              { value: "head", label: "HEAD" },
            ];
            if (historyScope() !== "all" && historyScope() !== "head") {
              opts.push({ value: "branch", label: historyScope() });
            }
            return opts;
          })()}
          onChange={(val) => {
            if (val === "all" || val === "head") {
              setHistoryScope(val);
            }
          }}
        />
        <button
          type="button"
          class="glass-btn !py-1 !px-2.5 text-[12px] shrink-0"
          title={t("applyPatch")}
          onClick={() => setApplyPatchOpen(true)}
        >
          <FileUp size={13} />
          <span class="hidden lg:inline">{t("applyPatch")}</span>
        </button>
        <button
          type="button"
          class={`glass-btn !py-1 !px-2.5 text-[12px] shrink-0 ${
            compareBarOpen() ? "!border-[var(--accent)]" : ""
          }`}
          style={
            compareBarOpen()
              ? { background: "var(--accent-soft)", color: "var(--accent)" }
              : undefined
          }
          title={t("compareShortcutHint")}
          onClick={() => {
            if (compareBarOpen()) {
              exitCompare();
            } else {
              setCompareBarOpen(true);
              const cur = selectedOid();
              if (cur && !compareBaseInput()) {
                setCompareBaseInput(cur);
              }
              scheduleVirtualMeasure();
            }
          }}
        >
          <GitCompareArrows size={13} />
          <span class="hidden sm:inline">{t("compareCommits")}</span>
        </button>
      </div>
      </Show>

      {/* Inline Multi-Select Action Bar */}
      <Show when={isMultiSelectActive() && !isHistoryPaneMaximized()}>
        <div
          class="glass-content banner-enter mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-[11.5px]"
          style={{ "border-color": "var(--purple)" }}
        >
          <div class="flex items-center gap-2">
            <span
              class="rounded-full px-2 py-0.5 font-semibold"
              style={{ background: "var(--purple-soft)", color: "var(--purple)" }}
            >
              {t("selectedCommitsCount").replace(
                "{count}",
                String(selectedRowsOldestFirst().length)
              )}
            </span>
            <span class="hidden md:inline text-[11px] text-[var(--text-muted)]">
              {t("multiSelectHint")}
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="glass-btn !py-0.5 !px-2 text-[11px]"
              style={{ color: "var(--purple)" }}
              onClick={() => setSquashRows(selectedRowsOldestFirst())}
            >
              <GitMerge size={11} />
              <span>{t("squashCommits")}</span>
            </button>
            <Show when={selectedRowsOldestFirst().length === 2}>
              <button
                type="button"
                class="glass-btn !py-0.5 !px-2 text-[11px]"
                style={{ color: "var(--accent)" }}
                onClick={() => {
                  const [base, target] = selectedRowsOldestFirst();
                  clearMultiSelect();
                  void runComparison(base.oid, target.oid);
                }}
              >
                <GitCompareArrows size={11} />
                <span>{t("compareCommits")}</span>
              </button>
            </Show>
            <button
              type="button"
              class="glass-btn !py-0.5 !px-2 text-[11px]"
              onClick={() => void handleBatchCherryPick(selectedRowsOldestFirst())}
            >
              <GitCommitHorizontal size={11} />
              <span>{t("cherryPick")}</span>
            </button>
            <button
              type="button"
              class="glass-btn !py-0.5 !px-2 text-[11px]"
              onClick={() => void handleExportPatch(selectedRowsOldestFirst())}
            >
              <FileDown size={11} />
              <span>{t("exportPatch")}</span>
            </button>
            <button
              type="button"
              class="glass-btn glass-btn-danger !py-0.5 !px-2 text-[11px]"
              onClick={() => void handleDropCommits(selectedRowsOldestFirst())}
            >
              <Trash2 size={11} />
              <span>{t("dropCommit")}</span>
            </button>
            <button
              type="button"
              class="glass-btn !p-1"
              title={t("clearSelection")}
              onClick={clearMultiSelect}
            >
              <X size={12} />
            </button>
          </div>
        </div>
      </Show>

      {/* Inline Commit Compare Bar */}
      <Show when={compareBarOpen()}>
        <CommitCompareBar
          baseRev={compareBaseInput()}
          targetRev={compareTargetInput()}
          mode={compareMode()}
          loading={compareLoading()}
          fetching={compareFetching()}
          onBaseChange={setCompareBaseInput}
          onTargetChange={setCompareTargetInput}
          onSelectBase={(rev) => {
            setCompareBaseInput(rev);
            const tg = compareTargetInput().trim();
            if (tg) void runComparison(rev, tg);
          }}
          onSelectTarget={(rev) => {
            setCompareTargetInput(rev);
            const b = compareBaseInput().trim();
            if (b) void runComparison(b, rev);
          }}
          onRunCompare={() => void runComparison(compareBaseInput(), compareTargetInput())}
          onCompareUpstream={() => openCompareWithRemote()}
          onFetchRefresh={() => void handleCompareFetchRefresh()}
          onSwap={swapCompare}
          onModeChange={handleCompareModeChange}
          onClose={exitCompare}
        />
      </Show>

      {/* Main Split Area: Top Commit Graph + Bottom Commit Detail */}
      <div ref={splitAreaRef} class="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top: Virtualized Canvas Commit Graph */}
      <div
        class="glass-content flex flex-1 min-h-[140px] flex-col overflow-hidden rounded-xl"
        style={{
          display: isHistoryPaneMaximized() ? "none" : undefined,
        }}
      >
        <div
          ref={scrollRef}
          class="flex-1 overflow-auto"
          onScroll={() => {
            if (contextMenu()) setContextMenu(null);
          }}
        >
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            <For each={rowVirtualizer.getVirtualItems()}>
              {(vItem) => {
                const row = () => historyRows()[vItem.index];
                return (
                  <Show when={row()}>
                    {(r) => {
                      const isBase = () => isRowCompareBase(r().oid);
                      const isTarget = () => isRowCompareTarget(r().oid);
                      const isMultiSelected = () =>
                        isMultiSelectActive() && selectedOids().has(r().oid);
                      const isSingleSelected = () =>
                        !isCompareActive() && !isMultiSelectActive() && selectedOid() === r().oid;
                      const isContextTarget = () => contextMenu()?.row.oid === r().oid;
                      return (
                        <div
                          class="flex items-center gap-2 px-2 text-[12px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            width: "100%",
                            height: `${ROW_H}px`,
                            transform: `translateY(${vItem.start}px)`,
                            "-webkit-user-select": "none",
                            "user-select": "none",
                            background: isBase() || isMultiSelected()
                              ? "var(--purple-soft)"
                              : isTarget() || isSingleSelected()
                              ? "var(--accent-soft)"
                              : isContextTarget()
                              ? "var(--glass-pill-hover)"
                              : undefined,
                            "box-shadow": isContextTarget()
                              ? "inset 0 0 0 1px var(--accent)"
                              : isMultiSelected()
                              ? "inset 2px 0 0 var(--purple)"
                              : undefined,
                          }}
                          onMouseDown={(e) => {
                            if (e.button === 2 || (e.button === 0 && e.ctrlKey)) {
                              e.preventDefault();
                            }
                          }}
                          onClick={(e) => handleRowClick(r(), e)}
                          onContextMenu={(e) => handleRowContextMenu(r(), e)}
                        >
                          <GraphCellCanvas row={r()} />
                          <div class="flex min-w-0 flex-1 items-center gap-1.5">
                            <Show when={isBase()}>
                              <span
                                class="shrink-0 rounded px-1 py-[0.5px] font-mono text-[9.5px] font-bold"
                                style={{ background: "var(--purple)", color: "#fff" }}
                              >
                                {t("badgeBase")}
                              </span>
                            </Show>
                            <Show when={isTarget()}>
                              <span
                                class="shrink-0 rounded px-1 py-[0.5px] font-mono text-[9.5px] font-bold"
                                style={{ background: "var(--accent)", color: "#fff" }}
                              >
                                {t("badgeTarget")}
                              </span>
                            </Show>
                            <Show when={bisectBadgeForOid(r().oid)}>
                              {(bb) => (
                                <span
                                  class="shrink-0 rounded px-1 py-[0.5px] font-mono text-[9.5px] font-bold"
                                  style={{ background: bb().bg, color: bb().color }}
                                >
                                  {bb().label}
                                </span>
                              )}
                            </Show>
                            <For each={r().refs.slice(0, 4)}>
                              {(b) => (
                                <span
                                  class="shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-semibold"
                                  style={badgeStyle(b.kind)}
                                >
                                  {b.name}
                                </span>
                              )}
                            </For>
                            <span class="truncate font-medium text-[var(--text-primary)]">
                              {r().summary}
                            </span>
                          </div>
                          <span class="hidden md:inline shrink-0 w-28 truncate text-right text-[11px] text-[var(--text-secondary)]">
                            {r().authorName}
                          </span>
                          <span class="shrink-0 w-16 text-right font-mono text-[10.5px] text-[var(--text-muted)]">
                            {r().shortOid}
                          </span>
                          <span class="hidden lg:inline shrink-0 w-20 text-right text-[11px] text-[var(--text-muted)]">
                            {formatRelativeTime(r().authorTime, prefs().lang)}
                          </span>
                        </div>
                      );
                    }}
                  </Show>
                );
              }}
            </For>
          </div>
          <Show when={!historyLoading() && historyRows().length === 0 && hasActiveFilters()}>
            <div class="flex flex-col items-center justify-center gap-2 py-12 text-[12px] text-[var(--text-muted)]">
              <Search size={20} class="opacity-40" />
              <span>{t("historyNoMatches")}</span>
              <button
                type="button"
                class="glass-btn !py-1 !px-3 text-[11.5px]"
                onClick={clearAllFilters}
              >
                {t("clearFilters")}
              </button>
            </div>
          </Show>
          <Show when={historyHasMore()}>
            <div class="flex justify-center py-2">
              <button
                class="glass-btn !py-1 !px-4 text-[11.5px]"
                onClick={() => void loadHistory(false)}
              >
                {t("loadMore")}
              </button>
            </div>
          </Show>
        </div>
      </div>

      {/* Bottom: Commit Comparison OR Single Commit Detail & File Diff */}
      <Show when={(isCompareActive() || isDetailVisible()) && !isHistoryPaneMaximized()}>
        <ResizeHandle
          orientation="horizontal"
          variant="gap"
          title={t("resizeHeightHint")}
          onDragStart={() => {
            startDetailRatio = layout.historyDetailRatio;
            startSplitHeight = Math.max(320, splitAreaRef?.clientHeight ?? 600);
          }}
          onDrag={(dy) => {
            updateLayout(
              "historyDetailRatio",
              clampDetailRatio(startDetailRatio - dy / startSplitHeight)
            );
            scheduleVirtualMeasure();
          }}
          onDragEnd={() => {
            persistLayout();
            scheduleVirtualMeasure();
          }}
          onStep={(step) => {
            const h = Math.max(320, splitAreaRef?.clientHeight ?? 600);
            updateLayout(
              "historyDetailRatio",
              clampDetailRatio(layout.historyDetailRatio - step / h),
              true
            );
            scheduleVirtualMeasure();
          }}
          onReset={() => {
            resetLayoutKey("historyDetailRatio");
            scheduleVirtualMeasure();
          }}
        />
      </Show>

      <Show
        when={isCompareActive()}
        fallback={
          <Show when={isDetailVisible() ? detail() : null}>
            {(det) => (
              <div
                ref={detailRowRef}
                class={
                  isHistoryPaneMaximized()
                    ? "flex min-h-0 flex-1 overflow-hidden"
                    : "flex shrink-0 overflow-hidden"
                }
                style={
                  isHistoryPaneMaximized()
                    ? undefined
                    : {
                        height: `${(layout.historyDetailRatio * 100).toFixed(2)}%`,
                        "min-height": "160px",
                        "max-height": "calc(100% - 148px)",
                      }
                }
              >
                <div
                  ref={metaCardRef}
                  class="glass-content flex shrink-0 flex-col overflow-hidden rounded-xl p-2.5"
                  style={{
                    width: `${layout.historyMetaWidth}px`,
                    "max-width": "60%",
                  }}
                >
                  <div
                    ref={commitInfoRef}
                    class="shrink-0 overflow-y-auto pb-1.5"
                    style={
                      layout.historyCommitInfoHeight !== null
                        ? {
                            height: `${layout.historyCommitInfoHeight}px`,
                            "max-height": "calc(100% - 76px)",
                          }
                        : { "max-height": "48%" }
                    }
                  >
                    <div class="flex items-start justify-between gap-2">
                      <div class="font-semibold text-[12.5px] select-text">{det().summary}</div>
                      <div class="flex shrink-0 items-center gap-1">
                        <button
                          class="glass-btn !p-1 shrink-0"
                          title={t("copyHash")}
                          onClick={() => {
                            void navigator.clipboard.writeText(det().oid);
                            notify("info", `${t("copiedToClipboard")} ${det().oid.slice(0, 7)}`);
                          }}
                        >
                          <Copy size={11} />
                        </button>
                        <button
                          class={`glass-btn !p-1 shrink-0 ${
                            isHistoryPaneMaximized() ? "!border-[var(--accent)]" : ""
                          }`}
                          title={
                            isHistoryPaneMaximized()
                              ? t("restoreDiffView")
                              : t("maximizeDiffView")
                          }
                          onClick={toggleHistoryPaneMaximize}
                        >
                          <Show when={isHistoryPaneMaximized()} fallback={<Maximize2 size={11} />}>
                            <Minimize2 size={11} />
                          </Show>
                        </button>
                        <button
                          class="glass-btn !p-1 shrink-0"
                          title={t("hideCommitDetail")}
                          onClick={hideCommitDetail}
                        >
                          <PanelBottomClose size={11} />
                        </button>
                      </div>
                    </div>
                    <Show when={det().body}>
                      <pre class="mt-1 whitespace-pre-wrap text-[11px] text-[var(--text-secondary)] select-text">
                        {det().body}
                      </pre>
                    </Show>
                    <div class="mt-1.5 flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
                      <span>{det().authorName}</span>
                      <span class="font-mono">{det().oid.slice(0, 10)}</span>
                    </div>

                    {/* Commit Actions */}
                    <div class="mt-2 flex flex-wrap gap-1">
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        style={{ color: "var(--accent)" }}
                        title={t("compareShortcutHint")}
                        onClick={() => startCompareFromCommit(det().oid)}
                      >
                        <GitCompareArrows size={10} />
                        <span>{t("compareWith")}</span>
                      </button>
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => void handleCreateBranchAt(det().oid, det().summary)}
                      >
                        <GitBranch size={10} />
                        <span>{t("createBranch")}</span>
                      </button>
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => void handleCherryPickCommit(det().oid)}
                      >
                        <GitCommitHorizontal size={10} />
                        <span>{t("cherryPick")}</span>
                      </button>
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => void handleRevertCommit(det().oid)}
                      >
                        <Undo2 size={10} />
                        <span>{t("revert")}</span>
                      </button>
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => setRebaseModalOnto(det().oid)}
                      >
                        <Layers size={10} />
                        <span>{t("interactiveRebase")}</span>
                      </button>
                      <button
                        class="glass-btn glass-btn-danger !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => void handleResetToCommit(det().oid, det().summary)}
                      >
                        <RotateCcw size={10} />
                        <span>{t("reset")}</span>
                      </button>
                    </div>
                  </div>

                  <ResizeHandle
                    orientation="horizontal"
                    variant="inline"
                    class="my-0.5"
                    title={t("resizeHeightHint")}
                    onDragStart={() => {
                      startCommitInfoHeight =
                        layout.historyCommitInfoHeight ??
                        commitInfoRef?.getBoundingClientRect().height ??
                        120;
                    }}
                    onDrag={(dy) => {
                      updateLayout(
                        "historyCommitInfoHeight",
                        clampCommitInfoHeight(startCommitInfoHeight + dy)
                      );
                    }}
                    onDragEnd={persistLayout}
                    onStep={(step) => {
                      const base =
                        layout.historyCommitInfoHeight ??
                        commitInfoRef?.getBoundingClientRect().height ??
                        120;
                      updateLayout(
                        "historyCommitInfoHeight",
                        clampCommitInfoHeight(base + step),
                        true
                      );
                    }}
                    onReset={() => resetLayoutKey("historyCommitInfoHeight")}
                  />

                  {/* Changed Files */}
                  <div class="min-h-[60px] flex-1 overflow-y-auto space-y-0.5 pt-1">
                    <For each={det().files}>
                      {(f) => {
                        const isMenuTarget = () => commitFileMenu()?.path === f.path;
                        return (
                        <div
                          class="flex items-center gap-2 rounded-lg px-2 py-1 text-[11.5px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                          style={{
                            background:
                              selectedFile() === f.path
                                ? "var(--accent-soft)"
                                : isMenuTarget()
                                ? "var(--glass-pill-hover)"
                                : undefined,
                            "box-shadow": isMenuTarget()
                              ? "inset 0 0 0 1px var(--accent)"
                              : undefined,
                          }}
                          onMouseDown={preventContextMenuSelection}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            window.getSelection()?.removeAllRanges();
                            setCommitFileMenu({
                              path: f.path,
                              status: f.status,
                              oid: det().oid,
                              x: e.clientX,
                              y: e.clientY,
                            });
                          }}
                          onClick={() => void openCommitFile(f.path)}
                        >
                          <span class="w-3 font-mono text-[10.5px] font-bold text-[var(--accent)]">
                            {f.status}
                          </span>
                          <span class="truncate" title={f.path}>
                            {f.path}
                          </span>
                        </div>
                        );
                      }}
                    </For>
                  </div>
                </div>

                <ResizeHandle
                  orientation="vertical"
                  variant="gap"
                  title={t("resizeWidthHint")}
                  onDragStart={() => {
                    startMetaWidth = layout.historyMetaWidth;
                  }}
                  onDrag={(dx) => {
                    updateLayout("historyMetaWidth", clampMetaWidth(startMetaWidth + dx));
                  }}
                  onDragEnd={persistLayout}
                  onStep={(step) => {
                    updateLayout("historyMetaWidth", clampMetaWidth(layout.historyMetaWidth + step), true);
                  }}
                  onReset={() => resetLayoutKey("historyMetaWidth")}
                />

                <div class="min-w-0 flex-1">
                  <HunkDiffViewer
                    diff={fileDiff()}
                    contextSource={
                      selectedFile()
                        ? { kind: "commit", oid: det().oid, filePath: selectedFile()! }
                        : null
                    }
                    blameRev={det().oid}
                    maximized={isHistoryPaneMaximized()}
                    onToggleMaximize={toggleHistoryPaneMaximize}
                    onCollapse={hideCommitDetail}
                    collapseTitle={t("hideCommitDetail")}
                  />
                </div>
              </div>
            )}
          </Show>
        }
      >
        <CommitComparePanel
          comparison={comparison()}
          loading={compareLoading()}
          baseLabel={compareBaseInput()}
          targetLabel={compareTargetInput()}
          selectedFile={compareSelectedFile()}
          fileDiff={compareFileDiff()}
          activeTab={compareTab()}
          maximized={isHistoryPaneMaximized()}
          canSyncPull={isComparingCurrentUpstream()}
          canSyncPush={isComparingCurrentUpstream()}
          onTabChange={setCompareTab}
          onSelectFile={(f) => {
            const comp = comparison();
            if (comp) void openCompareFile(comp, f);
          }}
          onSwap={swapCompare}
          onModeChange={handleCompareModeChange}
          onToggleMaximize={toggleHistoryPaneMaximize}
          onSyncPull={() => void handleCompareSync("pull")}
          onSyncPush={() => void handleCompareSync("push")}
          onClose={exitCompare}
        />
      </Show>
      </div>

      <CommitContextMenu
        menu={contextMenu()}
        hasCompareBase={compareBarOpen() && compareBaseInput().trim().length > 0}
        compareBaseOid={compareBaseInput().trim() || null}
        onClose={() => setContextMenu(null)}
        onEditMessage={(row) => setEditCommitOid(row.oid)}
        onCreateTag={(row) =>
          setCreateTagTarget({ oid: row.oid, shortOid: row.shortOid, summary: row.summary })
        }
        onCopyHash={(row) => {
          void navigator.clipboard.writeText(row.oid);
          notify("info", `${t("copiedToClipboard")} ${row.shortOid}`);
        }}
        onCopyMessage={(row) => void handleCopyCommitMessage(row)}
        onCompareStart={(row) => startCompareFromCommit(row.oid)}
        onCompareWithBase={(row) => {
          const base = compareBaseInput().trim();
          if (base) void runComparison(base, row.oid);
        }}
        onCreateBranch={(row) => void handleCreateBranchAt(row.oid, row.summary)}
        onCherryPick={(row) => void handleCherryPickCommit(row.oid)}
        onRevert={(row) => void handleRevertCommit(row.oid)}
        onInteractiveRebase={(row) => setRebaseModalOnto(row.oid)}
        onReset={(row) => void handleResetToCommit(row.oid, row.summary)}
        onExportPatch={(rows) => void handleExportPatch(rows)}
        onDropCommits={(rows) => void handleDropCommits(rows)}
        onSquashCommits={(rows) => setSquashRows(rows)}
        onBatchCherryPick={(rows) => void handleBatchCherryPick(rows)}
        onCompareTwo={(base, target) => {
          clearMultiSelect();
          void runComparison(base.oid, target.oid);
        }}
        onCopySelectedHashes={(rows) => {
          const text = rows.map((r) => r.oid).join("\n");
          void navigator.clipboard.writeText(text);
          notify("info", `${t("copiedToClipboard")} (${rows.length})`);
        }}
        bisectActive={bisectState().active}
        onBisectMark={(row, action) => void handleBisectMark(row, action)}
      />

      <EditCommitMessageModal
        oid={editCommitOid()}
        onClose={() => setEditCommitOid(null)}
        onReworded={handleCommitReworded}
      />

      <SquashCommitsModal
        rows={squashRows()}
        onClose={() => setSquashRows(null)}
        onSquashed={handleCommitsSquashed}
      />

      <CreateTagModal
        target={createTagTarget()}
        onClose={() => setCreateTagTarget(null)}
        onCreated={refreshAllActiveRepo}
      />

      <ApplyPatchModal
        open={applyPatchOpen()}
        onClose={() => setApplyPatchOpen(false)}
        onApplied={refreshAllActiveRepo}
      />

      <ContextMenu
        open={commitFileMenu() !== null}
        x={commitFileMenu()?.x ?? 0}
        y={commitFileMenu()?.y ?? 0}
        header={
          commitFileMenu()
            ? {
                badge: commitFileMenu()!.status,
                title:
                  commitFileMenu()!.path.split(/[\\/]/).pop() || commitFileMenu()!.path,
              }
            : undefined
        }
        items={buildCommitFileMenuItems()}
        onClose={() => setCommitFileMenu(null)}
      />
    </div>
  );
}

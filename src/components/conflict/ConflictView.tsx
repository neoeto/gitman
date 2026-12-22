import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  Code2,
  Columns3,
  ExternalLink,
  Eye,
  GitMerge,
  Highlighter,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  Wand2,
  X,
} from "lucide-solid";
import {
  defaultKeymap,
  history,
  historyKeymap,
  redo,
  undo,
} from "@codemirror/commands";
import {
  Compartment,
  EditorState,
  type Extension,
  type StateField,
} from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { ipc } from "@/lib/ipc";
import { loadLanguageExtension } from "@/lib/langLoader";
import { createSlideState } from "@/lib/motion";
import {
  computeMergeModel,
  computeRegionReplacement,
  findRemainingConflictMarkers,
  hasWorkingDivergence,
  joinLinesPreserve,
  parseConflictBlocks,
  splitLinesPreserve,
  type MergeModel,
  type RegionAction,
} from "@/lib/merge3";
import type { ConflictContent } from "@/lib/types";
import { confirmDialog } from "@/stores/dialogStore";
import {
  activeConflictFile,
  activeRepoPath,
  conflictMaximized,
  handleError,
  notify,
  opState,
  prefs,
  refreshAllActiveRepo,
  repoStatus,
  setActiveConflictFile,
  setActiveView,
  setConflictMaximized,
  sidebarCollapsed,
  t,
  updatePrefs,
} from "@/stores/appStore";
import {
  activeRegionField,
  buildInitialLiveRegions,
  buildLineRangeChange,
  createAdaptiveSyntaxHighlighting,
  createMergeDecorationsExtension,
  createMergeEditorTheme,
  createMergeHistoryInverter,
  createMergeRegionsField,
  createRawConflictMarkersDecoration,
  getLinesFromDoc,
  measureRegionY,
  replaceRegionsEffect,
  setActiveRegionEffect,
  setWordDiffEffect,
  wordDiffField,
  type LiveRegion,
} from "./mergeExtensions";
import { MergeGutter, type GutterGeometryItem } from "./MergeGutter";
import { OverviewRuler } from "./OverviewRuler";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

type ViewMode = "three-way" | "raw";

export function ConflictView() {
  const [content, setContent] = createSignal<ConflictContent | null>(null);
  const [model, setModel] = createSignal<MergeModel | null>(null);
  const [liveRegions, setLiveRegions] = createSignal<LiveRegion[]>([]);
  const [activeRegionId, setActiveRegionId] = createSignal<number | null>(null);
  const [centerLineCount, setCenterLineCount] = createSignal(1);
  const [viewMode, setViewMode] = createSignal<ViewMode>("three-way");
  const [showBase, setShowBase] = createSignal(false);
  const [fileListCollapsed, setFileListCollapsed] = createSignal(false);
  const [divergenceNotice, setDivergenceNotice] = createSignal(false);
  const [rawText, setRawText] = createSignal("");
  const [centerText, setCenterText] = createSignal("");
  const [paneHeight, setPaneHeight] = createSignal(400);
  const [leftGutterItems, setLeftGutterItems] = createStore<GutterGeometryItem[]>([]);
  const [rightGutterItems, setRightGutterItems] = createStore<GutterGeometryItem[]>([]);
  const fileListPhase = createSlideState(() => !fileListCollapsed(), 175);
  const baseDrawerPhase = createSlideState(() => showBase(), 175);
  const [fileStats, setFileStats] = createSignal<
    Record<string, { unresolvedConflicts: number; unresolvedChanges: number; total: number }>
  >({});
  const paneWeights = () => layout.conflictPaneWeights;
  const [resizingDivider, setResizingDivider] = createSignal<"left" | "right" | null>(null);
  const [resolveGuardOpen, setResolveGuardOpen] = createSignal(false);

  let conflictRootRef: HTMLDivElement | undefined;
  let mergeAreaRef: HTMLDivElement | undefined;
  let startFileListWidth = layout.conflictFileListWidth;
  let startBaseRatio = layout.conflictBaseDrawerRatio;
  let startMergeAreaHeight = 400;

  let leftHost: HTMLDivElement | undefined;
  let centerHost: HTMLDivElement | undefined;
  let rightHost: HTMLDivElement | undefined;
  let rawHost: HTMLDivElement | undefined;
  let baseHost: HTMLDivElement | undefined;
  let mergeContainer: HTMLDivElement | undefined;

  let leftView: EditorView | undefined;
  let centerView: EditorView | undefined;
  let rightView: EditorView | undefined;
  let rawView: EditorView | undefined;
  let baseView: EditorView | undefined;

  const themeCompartment = new Compartment();

  let leftRegionsField: StateField<LiveRegion[]> | undefined;
  let centerRegionsField: StateField<LiveRegion[]> | undefined;
  let rightRegionsField: StateField<LiveRegion[]> | undefined;

  let loadedFileKey = "";
  let loadSeq = 0;
  let baseLoadedKey = "";
  let baseSeq = 0;
  let resizeObserver: ResizeObserver | undefined;
  let geometryRaf = 0;
  let scrollAnimRaf = 0;
  let rawSyncingFromEditor = false;
  type PaneSide = "left" | "center" | "right";
  let scrollOwner: PaneSide | null = null;
  let scrollOwnerTimer: ReturnType<typeof setTimeout> | undefined;
  const ignoreScroll: Record<PaneSide, { x: number; y: number; until: number }> = {
    left: { x: -1, y: -1, until: 0 },
    center: { x: -1, y: -1, until: 0 },
    right: { x: -1, y: -1, until: 0 },
  };
  const lastScroll: Record<PaneSide, { x: number; y: number }> = {
    left: { x: 0, y: 0 },
    center: { x: 0, y: 0 },
    right: { x: 0, y: 0 },
  };

  const conflictFiles = createMemo(() => repoStatus()?.conflicted ?? []);
  const remainingMarkers = createMemo(() => {
    const c = content();
    if (!c || c.isBinary) return [];
    const text = viewMode() === "raw" ? rawText() : centerText();
    return findRemainingConflictMarkers(text, {
      base: c.hasBase ? c.base : undefined,
      ours: c.hasOurs ? c.ours : undefined,
      theirs: c.hasTheirs ? c.theirs : undefined,
    });
  });
  const markerLinesPreview = createMemo(() => {
    const hits = remainingMarkers();
    if (hits.length === 0) return "";
    const shown = hits.slice(0, 3).map((h) => h.line);
    return hits.length > 3 ? `${shown.join(", ")}...` : shown.join(", ");
  });

  const allChangeRegions = createMemo(() =>
    liveRegions().filter((r) => r.kind !== "equal")
  );
  const conflictRegions = createMemo(() =>
    liveRegions().filter((r) => r.kind === "conflict")
  );
  const unresolvedConflicts = createMemo(() =>
    conflictRegions().filter((r) => r.status === "unresolved")
  );
  const unresolvedNonConflicting = createMemo(() =>
    liveRegions().filter(
      (r) => r.kind !== "equal" && r.kind !== "conflict" && r.status === "unresolved"
    )
  );
  const totalUnresolved = createMemo(
    () => unresolvedConflicts().length + unresolvedNonConflicting().length
  );
  const activeRegion = createMemo(() => {
    const id = activeRegionId();
    if (id === null) return null;
    return liveRegions().find((r) => r.id === id) ?? null;
  });
  const activeConflictIndex = createMemo(() => {
    const id = activeRegionId();
    if (id === null) return -1;
    return conflictRegions().findIndex((r) => r.id === id);
  });
  const activeChangeIndex = createMemo(() => {
    const id = activeRegionId();
    if (id === null) return -1;
    return allChangeRegions().findIndex((r) => r.id === id);
  });

  const destroyThreeWayViews = () => {
    leftView?.destroy();
    centerView?.destroy();
    rightView?.destroy();
    leftView = undefined;
    centerView = undefined;
    rightView = undefined;
    leftRegionsField = undefined;
    centerRegionsField = undefined;
    rightRegionsField = undefined;
  };

  const destroyRawView = () => {
    rawView?.destroy();
    rawView = undefined;
  };

  const destroyBaseView = () => {
    baseView?.destroy();
    baseView = undefined;
    baseLoadedKey = "";
  };

  const cancelScrollAnim = () => {
    if (scrollAnimRaf) {
      cancelAnimationFrame(scrollAnimRaf);
      scrollAnimRaf = 0;
    }
  };

  const destroyAllViews = () => {
    destroyThreeWayViews();
    destroyRawView();
    destroyBaseView();
    cancelScrollAnim();
    if (geometryRaf) {
      cancelAnimationFrame(geometryRaf);
      geometryRaf = 0;
    }
  };

  onCleanup(() => {
    resizeObserver?.disconnect();
    if (scrollOwnerTimer) clearTimeout(scrollOwnerTimer);
    destroyAllViews();
  });

  const updateGutterGeometry = () => {
    if (!centerView || !centerRegionsField) return;
    const cRegs = centerView.state.field(centerRegionsField, false) ?? [];
    const lRegs = leftView && leftRegionsField ? leftView.state.field(leftRegionsField, false) ?? [] : [];
    const rRegs = rightView && rightRegionsField ? rightView.state.field(rightRegionsField, false) ?? [] : [];

    const lMap = new Map(lRegs.map((r) => [r.id, r]));
    const rMap = new Map(rRegs.map((r) => [r.id, r]));

    const nextHeight = mergeContainer?.clientHeight ?? 400;
    setPaneHeight(nextHeight);

    const nextLeft: GutterGeometryItem[] = [];
    const nextRight: GutterGeometryItem[] = [];

    for (const cr of cRegs) {
      if (cr.kind === "equal") continue;
      const cY = measureRegionY(centerView, cr.startLine, cr.endLine);

      if (cr.kind !== "theirs-only" && leftView) {
        const lr = lMap.get(cr.id);
        if (lr) {
          const lY = measureRegionY(leftView, lr.startLine, lr.endLine);
          nextLeft.push({
            id: cr.id,
            kind: cr.kind,
            status: cr.status,
            sourceTop: lY.top,
            sourceBottom: lY.bottom,
            targetTop: cY.top,
            targetBottom: cY.bottom,
          });
        }
      }

      if (cr.kind !== "ours-only" && rightView) {
        const rr = rMap.get(cr.id);
        if (rr) {
          const rY = measureRegionY(rightView, rr.startLine, rr.endLine);
          nextRight.push({
            id: cr.id,
            kind: cr.kind,
            status: cr.status,
            sourceTop: rY.top,
            sourceBottom: rY.bottom,
            targetTop: cY.top,
            targetBottom: cY.bottom,
          });
        }
      }
    }

    setLeftGutterItems(reconcile(nextLeft, { key: "id" }));
    setRightGutterItems(reconcile(nextRight, { key: "id" }));
  };

  const scheduleGeometryUpdate = () => {
    if (geometryRaf) return;
    geometryRaf = requestAnimationFrame(() => {
      geometryRaf = 0;
      updateGutterGeometry();
    });
  };

  createEffect(() => {
    // Sync gutter geometry once on layout chrome toggles or layout resets (ResizeObserver handles exact size changes)
    void sidebarCollapsed();
    void conflictMaximized();
    void fileListCollapsed();
    void showBase();
    void layout.sidebarWidth;
    void layout.conflictFileListWidth;
    void layout.conflictBaseDrawerRatio;
    void layout.conflictPaneWeights;
    scheduleGeometryUpdate();
  });

  const getRegionDocSpan = (
    view: EditorView,
    r: LiveRegion
  ): { top: number; bottom: number } => {
    const total = view.state.doc.lines;
    if (total === 0) return { top: 0, bottom: 0 };
    if (r.endLine <= r.startLine) {
      const y =
        r.startLine >= total
          ? view.lineBlockAt(view.state.doc.line(total).from).bottom
          : view.lineBlockAt(view.state.doc.line(Math.max(1, r.startLine + 1)).from).top;
      return { top: y, bottom: y };
    }
    const first = view.lineBlockAt(
      view.state.doc.line(Math.max(1, Math.min(total, r.startLine + 1))).from
    );
    const last = view.lineBlockAt(
      view.state.doc.line(Math.max(1, Math.min(total, r.endLine))).from
    );
    return { top: first.top, bottom: last.bottom };
  };

  const mapScrollY = (
    srcView: EditorView,
    srcRegs: LiveRegion[],
    tgtView: EditorView,
    tgtRegs: LiveRegion[],
    srcScrollTop: number,
    anchorOffset: number
  ): number => {
    const srcMax = Math.max(0, srcView.scrollDOM.scrollHeight - srcView.scrollDOM.clientHeight);
    const tgtMax = Math.max(0, tgtView.scrollDOM.scrollHeight - tgtView.scrollDOM.clientHeight);
    if (srcScrollTop <= 0) return 0;
    if (srcMax > 0 && srcScrollTop >= srcMax - 0.5) return tgtMax;

    const srcAnchorY = srcScrollTop + anchorOffset;
    let chosen: LiveRegion | null = null;
    let chosenSpan = { top: 0, bottom: 0 };
    for (const r of srcRegs) {
      const span = getRegionDocSpan(srcView, r);
      if (srcAnchorY >= span.top && srcAnchorY <= span.bottom) {
        chosen = r;
        chosenSpan = span;
        break;
      }
      if (span.top <= srcAnchorY) {
        chosen = r;
        chosenSpan = span;
      } else {
        break;
      }
    }
    if (!chosen) return 0;

    const tgtReg = tgtRegs.find((r) => r.id === chosen!.id);
    if (!tgtReg) return tgtView.scrollDOM.scrollTop;
    const tgtSpan = getRegionDocSpan(tgtView, tgtReg);

    const srcHeight = chosenSpan.bottom - chosenSpan.top;
    const tgtHeight = tgtSpan.bottom - tgtSpan.top;
    const frac =
      srcHeight > 0
        ? Math.max(0, Math.min(1, (srcAnchorY - chosenSpan.top) / srcHeight))
        : 0;
    const tgtAnchorY = tgtSpan.top + frac * tgtHeight;
    return Math.max(0, Math.min(tgtMax, tgtAnchorY - anchorOffset));
  };

  const claimScrollOwner = (side: PaneSide) => {
    scrollOwner = side;
    if (scrollOwnerTimer) clearTimeout(scrollOwnerTimer);
    scrollOwnerTimer = setTimeout(() => {
      if (scrollOwner === side) scrollOwner = null;
    }, 220);
  };

  const syncScrollFrom = (source: PaneSide) => {
    if (scrollAnimRaf) return;
    const viewMap: Record<PaneSide, EditorView | undefined> = {
      left: leftView,
      center: centerView,
      right: rightView,
    };
    const fieldMap: Record<PaneSide, StateField<LiveRegion[]> | undefined> = {
      left: leftRegionsField,
      center: centerRegionsField,
      right: rightRegionsField,
    };
    const srcView = viewMap[source];
    const srcField = fieldMap[source];
    if (!srcView || !srcField) return;

    const now = performance.now();
    const srcTop = srcView.scrollDOM.scrollTop;
    const srcLeft = srcView.scrollDOM.scrollLeft;
    const prev = lastScroll[source];
    const didScrollY = Math.abs(srcTop - prev.y) >= 0.5;
    const didScrollX = Math.abs(srcLeft - prev.x) >= 0.5;
    lastScroll[source] = { x: srcLeft, y: srcTop };

    const ignored = ignoreScroll[source];
    const matchesIgnoredY = ignored.y < 0 || Math.abs(srcTop - ignored.y) < 3;
    const matchesIgnoredX = ignored.x < 0 || Math.abs(srcLeft - ignored.x) < 3;
    if (now < ignored.until && matchesIgnoredY && matchesIgnoredX) {
      return;
    }
    if (scrollOwner !== null && scrollOwner !== source) {
      return;
    }
    claimScrollOwner(source);

    const srcRegs = srcView.state.field(srcField, false);
    const hasSrcRegs = Boolean(srcRegs && srcRegs.length > 0);
    const anchorOffset = Math.min(srcView.scrollDOM.clientHeight * 0.35, 160);
    const allSides: PaneSide[] = ["left", "center", "right"];

    for (const side of allSides) {
      if (side === source) continue;
      const tgtView = viewMap[side];
      const tgtField = fieldMap[side];
      if (!tgtView || !tgtField) continue;

      let nextY = tgtView.scrollDOM.scrollTop;
      let nextX = tgtView.scrollDOM.scrollLeft;
      let updateY = false;
      let updateX = false;

      if (didScrollY && hasSrcRegs) {
        const tgtRegs = tgtView.state.field(tgtField, false);
        if (tgtRegs && tgtRegs.length > 0) {
          const mappedY = mapScrollY(
            srcView,
            srcRegs!,
            tgtView,
            tgtRegs,
            srcTop,
            anchorOffset
          );
          if (Math.abs(nextY - mappedY) >= 0.5) {
            nextY = mappedY;
            updateY = true;
          }
        }
      }

      if (didScrollX) {
        const tgtMaxX = Math.max(
          0,
          tgtView.scrollDOM.scrollWidth - tgtView.scrollDOM.clientWidth
        );
        const mappedX = Math.max(0, Math.min(tgtMaxX, srcLeft));
        if (Math.abs(nextX - mappedX) >= 0.5) {
          nextX = mappedX;
          updateX = true;
        }
      }

      if (updateY || updateX) {
        if (updateY) tgtView.scrollDOM.scrollTop = nextY;
        if (updateX) tgtView.scrollDOM.scrollLeft = nextX;
        const appliedX = tgtView.scrollDOM.scrollLeft;
        const appliedY = tgtView.scrollDOM.scrollTop;
        ignoreScroll[side] = { x: appliedX, y: appliedY, until: now + 120 };
        lastScroll[side] = { x: appliedX, y: appliedY };
      }
    }

    // Update SVG ribbons & buttons in the exact same paint frame as vertical scroll
    if (didScrollY || !didScrollX) {
      updateGutterGeometry();
    }
  };

  const syncSideRegionStatuses = (regions: LiveRegion[]) => {
    const statusMap = new Map(regions.map((r) => [r.id, r.status]));
    if (leftView && leftRegionsField) {
      const cur = leftView.state.field(leftRegionsField);
      const next = cur.map((r) => {
        const s = statusMap.get(r.id);
        return s && s !== r.status ? { ...r, status: s } : r;
      });
      leftView.dispatch({ effects: replaceRegionsEffect.of(next) });
    }
    if (rightView && rightRegionsField) {
      const cur = rightView.state.field(rightRegionsField);
      const next = cur.map((r) => {
        const s = statusMap.get(r.id);
        return s && s !== r.status ? { ...r, status: s } : r;
      });
      rightView.dispatch({ effects: replaceRegionsEffect.of(next) });
    }
  };

  const updateCurrentFileStats = (filePath: string, regions: LiveRegion[]) => {
    const changes = regions.filter((r) => r.kind !== "equal");
    const unresolvedConflicts = changes.filter(
      (r) => r.kind === "conflict" && r.status === "unresolved"
    ).length;
    const unresolvedChanges = changes.filter(
      (r) => r.kind !== "conflict" && r.status === "unresolved"
    ).length;
    setFileStats((prev) => ({
      ...prev,
      [filePath]: { unresolvedConflicts, unresolvedChanges, total: changes.length },
    }));
  };

  const clampFileListWidth = (next: number) => {
    const totalW = conflictRootRef?.clientWidth ?? window.innerWidth;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.conflictFileListWidth.max,
      Math.max(LAYOUT_LIMITS.conflictFileListWidth.min, totalW - 420)
    );
    return Math.round(
      clampNumber(next, LAYOUT_LIMITS.conflictFileListWidth.min, dynamicMax)
    );
  };

  const clampBaseDrawerRatio = (next: number) => {
    const totalH = Math.max(260, mergeAreaRef?.clientHeight ?? 480);
    const minRatio = Math.max(LAYOUT_LIMITS.conflictBaseDrawerRatio.min, 100 / totalH);
    const maxRatio = Math.min(
      LAYOUT_LIMITS.conflictBaseDrawerRatio.max,
      Math.max(minRatio, (totalH - 140) / totalH)
    );
    return clampNumber(next, minRatio, maxRatio);
  };

  const startPaneResize = (divider: "left" | "right", ev: PointerEvent) => {
    ev.preventDefault();
    if (!mergeContainer) return;
    const startX = ev.clientX;
    const initial: [number, number, number] = [...paneWeights()];
    const totalWeight = initial[0] + initial[1] + initial[2];
    // Subtract fixed chrome (two 52px gutters + 12px ruler + two 6px splitters)
    const availableWidth = Math.max(240, mergeContainer.clientWidth - 128);
    const minWeight = totalWeight * 0.12;
    setResizingDivider(divider);
    document.body.classList.add("is-resizing-col");

    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      const dWeight = (dx / availableWidth) * totalWeight;
      let [l, c, r] = initial;
      if (divider === "left") {
        const pair = l + c;
        l = Math.max(minWeight, Math.min(pair - minWeight, l + dWeight));
        c = pair - l;
      } else {
        const pair = c + r;
        c = Math.max(minWeight, Math.min(pair - minWeight, c + dWeight));
        r = pair - c;
      }
      updateLayout("conflictPaneWeights", [l, c, r]);
      scheduleGeometryUpdate();
    };

    const onUp = () => {
      setResizingDivider(null);
      document.body.classList.remove("is-resizing-col");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      persistLayout();
      scheduleGeometryUpdate();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const resetPaneWeights = () => {
    resetLayoutKey("conflictPaneWeights");
    scheduleGeometryUpdate();
  };

  const computeTargetScrollTopForRegion = (
    view: EditorView,
    field: StateField<LiveRegion[]>,
    regionId: number
  ): number | null => {
    const regs = view.state.field(field, false);
    const reg = regs?.find((r) => r.id === regionId);
    if (!reg) return null;
    const span = getRegionDocSpan(view, reg);
    const vh = view.scrollDOM.clientHeight;
    const maxScroll = Math.max(0, view.scrollDOM.scrollHeight - vh);
    const regionH = span.bottom - span.top;
    // Center compact chunks; for tall chunks (>50% viewport), place start near top 22% so buttons & header are visible
    const desired =
      regionH > vh * 0.5
        ? span.top - Math.min(vh * 0.22, 120)
        : (span.top + span.bottom) * 0.5 - vh * 0.42;
    return Math.max(0, Math.min(maxScroll, desired));
  };

  const scrollPanesToRegion = (regionId: number, animate = true) => {
    cancelScrollAnim();

    const entries: {
      side: PaneSide;
      view: EditorView;
      start: number;
      target: number;
    }[] = [];

    const candidates: [PaneSide, EditorView | undefined, StateField<LiveRegion[]> | undefined][] = [
      ["left", leftView, leftRegionsField],
      ["center", centerView, centerRegionsField],
      ["right", rightView, rightRegionsField],
    ];

    let maxDelta = 0;
    for (const [side, view, field] of candidates) {
      if (!view || !field) continue;
      const target = computeTargetScrollTopForRegion(view, field, regionId);
      if (target === null) continue;
      const start = view.scrollDOM.scrollTop;
      maxDelta = Math.max(maxDelta, Math.abs(target - start));
      entries.push({ side, view, start, target });
    }
    if (entries.length === 0) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reducedMotion || maxDelta < 2) {
      const now = performance.now();
      for (const e of entries) {
        e.view.scrollDOM.scrollTop = e.target;
        const appliedX = e.view.scrollDOM.scrollLeft;
        const appliedY = e.view.scrollDOM.scrollTop;
        ignoreScroll[e.side] = { x: appliedX, y: appliedY, until: now + 140 };
        lastScroll[e.side] = { x: appliedX, y: appliedY };
      }
      updateGutterGeometry();
      return;
    }

    // Adaptive duration (220ms–360ms) with smooth easeOutCubic deceleration
    const duration = Math.max(220, Math.min(360, 200 + maxDelta * 0.14));
    const startedAt = performance.now();

    const tick = (now: number) => {
      const tNorm = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - tNorm, 3);
      for (const e of entries) {
        const y = e.start + (e.target - e.start) * eased;
        e.view.scrollDOM.scrollTop = y;
        const appliedX = e.view.scrollDOM.scrollLeft;
        const appliedY = e.view.scrollDOM.scrollTop;
        ignoreScroll[e.side] = { x: appliedX, y: appliedY, until: now + 140 };
        lastScroll[e.side] = { x: appliedX, y: appliedY };
      }
      updateGutterGeometry();
      if (tNorm < 1) {
        scrollAnimRaf = requestAnimationFrame(tick);
      } else {
        scrollAnimRaf = 0;
      }
    };

    scrollAnimRaf = requestAnimationFrame(tick);
  };

  const setActiveRegion = (
    id: number | null,
    scrollIntoView = false,
    animate = true
  ) => {
    setActiveRegionId(id);
    const eff = setActiveRegionEffect.of(id);
    leftView?.dispatch({ effects: eff });
    centerView?.dispatch({ effects: eff });
    rightView?.dispatch({ effects: eff });

    if (id !== null && scrollIntoView) {
      scrollPanesToRegion(id, animate);
    } else {
      scheduleGeometryUpdate();
    }
  };

  const jumpChange = (delta: number) => {
    const all = allChangeRegions();
    if (all.length === 0) return;

    const curIdx = activeChangeIndex();
    const len = all.length;

    if (curIdx < 0) {
      const target =
        delta > 0
          ? all.find((r) => r.status === "unresolved")
          : [...all].reverse().find((r) => r.status === "unresolved");
      if (target) setActiveRegion(target.id, true);
      return;
    }

    const step = delta > 0 ? 1 : -1;
    for (let offset = 1; offset <= len; offset++) {
      const idx = (curIdx + step * offset + len) % len;
      const candidate = all[idx];
      if (candidate.status === "unresolved") {
        setActiveRegion(candidate.id, true);
        return;
      }
    }
  };

  const mountThreeWayEditors = async (
    c: ConflictContent,
    m: MergeModel,
    token: number
  ) => {
    destroyThreeWayViews();
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    if (token !== loadSeq) return;
    if (!leftHost || !centerHost || !rightHost) return;

    const langExt = await loadLanguageExtension(c.path);
    if (token !== loadSeq || !leftHost || !centerHost || !rightHost) return;

    const themeExt = themeCompartment.of(createMergeEditorTheme(prefs().fontSize));
    const highlightExt = createAdaptiveSyntaxHighlighting();
    const noAssistExt = EditorView.contentAttributes.of({
      autocomplete: "off",
      autocorrect: "off",
      autocapitalize: "off",
      spellcheck: "false",
    });
    const makeCommon = (extra: Extension[]): Extension[] => {
      const arr: Extension[] = [lineNumbers(), themeExt, highlightExt, noAssistExt, ...extra];
      if (langExt) arr.push(langExt);
      return arr;
    };

    const initLeft = buildInitialLiveRegions(m.regions, "ours");
    const initCenter = buildInitialLiveRegions(m.regions, "center");
    const initRight = buildInitialLiveRegions(m.regions, "theirs");

    leftRegionsField = createMergeRegionsField(initLeft);
    centerRegionsField = createMergeRegionsField(initCenter);
    rightRegionsField = createMergeRegionsField(initRight);

    const firstTargetId =
      m.conflictRegionIds[0] ??
      m.regions.find((r) => r.kind !== "equal")?.id ??
      null;
    setActiveRegionId(firstTargetId);
    setLiveRegions(initCenter);
    setCenterLineCount(Math.max(1, m.initialCenterLines.length));
    setCenterText(m.initialCenterLines.join("\n"));
    updateCurrentFileStats(c.path, initCenter);

    leftView = new EditorView({
      state: EditorState.create({
        doc: m.oursLines.join("\n"),
        extensions: makeCommon([
          EditorState.readOnly.of(true),
          keymap.of(defaultKeymap),
          leftRegionsField,
          activeRegionField.init(() => firstTargetId),
          wordDiffField.init(() => prefs().wordDiff ?? true),
          createMergeDecorationsExtension(leftRegionsField, "ours"),
        ]),
      }),
      parent: leftHost,
    });

    centerView = new EditorView({
      state: EditorState.create({
        doc: m.initialCenterLines.join("\n"),
        extensions: makeCommon([
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          centerRegionsField,
          activeRegionField.init(() => firstTargetId),
          wordDiffField.init(() => prefs().wordDiff ?? true),
          createMergeHistoryInverter(centerRegionsField),
          createMergeDecorationsExtension(centerRegionsField, "center"),
          EditorView.updateListener.of((u) => {
            if (!centerRegionsField) return;
            const prevRegs = u.startState.field(centerRegionsField);
            const nextRegs = u.state.field(centerRegionsField);
            if (u.docChanged || prevRegs !== nextRegs) {
              setLiveRegions(nextRegs);
              setCenterLineCount(Math.max(1, u.state.doc.lines));
              if (u.docChanged) {
                setCenterText(u.state.doc.toString());
              }
              syncSideRegionStatuses(nextRegs);
              updateCurrentFileStats(c.path, nextRegs);
              scheduleGeometryUpdate();
            } else if (u.geometryChanged || u.viewportChanged) {
              scheduleGeometryUpdate();
            }
          }),
        ]),
      }),
      parent: centerHost,
    });

    rightView = new EditorView({
      state: EditorState.create({
        doc: m.theirsLines.join("\n"),
        extensions: makeCommon([
          EditorState.readOnly.of(true),
          keymap.of(defaultKeymap),
          rightRegionsField,
          activeRegionField.init(() => firstTargetId),
          wordDiffField.init(() => prefs().wordDiff ?? true),
          createMergeDecorationsExtension(rightRegionsField, "theirs"),
        ]),
      }),
      parent: rightHost,
    });

    const bindScrollSync = (view: EditorView, side: PaneSide) => {
      const dom = view.scrollDOM;
      ignoreScroll[side] = { x: -1, y: -1, until: 0 };
      lastScroll[side] = { x: dom.scrollLeft, y: dom.scrollTop };
      const takeControl = () => {
        cancelScrollAnim();
        claimScrollOwner(side);
      };
      dom.addEventListener("wheel", takeControl, { passive: true });
      dom.addEventListener("pointerdown", takeControl, { passive: true });
      dom.addEventListener("touchstart", takeControl, { passive: true });
      dom.addEventListener("keydown", takeControl, { passive: true });
      dom.addEventListener("scroll", () => syncScrollFrom(side), { passive: true });
    };
    bindScrollSync(leftView, "left");
    bindScrollSync(centerView, "center");
    bindScrollSync(rightView, "right");

    resizeObserver?.disconnect();
    if (mergeContainer) {
      resizeObserver = new ResizeObserver(() => scheduleGeometryUpdate());
      resizeObserver.observe(mergeContainer);
    }

    scheduleGeometryUpdate();
    if (firstTargetId !== null) {
      requestAnimationFrame(() => setActiveRegion(firstTargetId, true, false));
    }
  };

  const mountRawEditor = async (filePath: string, initial: string, token: number) => {
    destroyRawView();
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    if (token !== loadSeq || !rawHost) return;
    const langExt = await loadLanguageExtension(filePath);
    if (token !== loadSeq || !rawHost) return;

    const extensions: Extension[] = [
      lineNumbers(),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      themeCompartment.of(createMergeEditorTheme(prefs().fontSize)),
      createAdaptiveSyntaxHighlighting(),
      EditorView.contentAttributes.of({
        autocomplete: "off",
        autocorrect: "off",
        autocapitalize: "off",
        spellcheck: "false",
      }),
      createRawConflictMarkersDecoration(),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          rawSyncingFromEditor = true;
          setRawText(u.state.doc.toString());
          rawSyncingFromEditor = false;
        }
      }),
    ];
    if (langExt) extensions.push(langExt);

    rawView = new EditorView({
      state: EditorState.create({ doc: initial, extensions }),
      parent: rawHost,
    });
  };

  const mountBaseEditor = async (
    filePath: string,
    baseText: string,
    key: string,
    token: number
  ) => {
    destroyBaseView();
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    if (token !== baseSeq || !baseHost) return;
    const langExt = await loadLanguageExtension(filePath);
    if (token !== baseSeq || !baseHost) return;

    const extensions: Extension[] = [
      lineNumbers(),
      EditorState.readOnly.of(true),
      keymap.of(defaultKeymap),
      themeCompartment.of(createMergeEditorTheme(prefs().fontSize)),
      createAdaptiveSyntaxHighlighting(),
    ];
    if (langExt) extensions.push(langExt);

    baseView = new EditorView({
      state: EditorState.create({ doc: baseText, extensions }),
      parent: baseHost,
    });
    baseLoadedKey = key;
  };

  // Lazily mount syntax-highlighted read-only CM6 viewer for Base Ancestor drawer
  createEffect(() => {
    const c = content();
    const phase = baseDrawerPhase();
    if (!c || c.isBinary || !c.hasBase || phase === "closed") {
      baseSeq++;
      destroyBaseView();
      return;
    }
    if (phase === "closing") return;
    const key = `${loadedFileKey}::${c.path}::${c.base.length}`;
    if (baseView && baseLoadedKey === key) return;
    const token = ++baseSeq;
    void mountBaseEditor(c.path, c.base, key, token);
  });

  // Keep all mounted CodeMirror editors synced with Settings > Code Font Size
  let prevFontSize = prefs().fontSize;
  createEffect(() => {
    const size = prefs().fontSize;
    if (size === prevFontSize) return;
    prevFontSize = size;
    const eff = themeCompartment.reconfigure(createMergeEditorTheme(size));
    leftView?.dispatch({ effects: eff });
    centerView?.dispatch({ effects: eff });
    rightView?.dispatch({ effects: eff });
    rawView?.dispatch({ effects: eff });
    baseView?.dispatch({ effects: eff });
    scheduleGeometryUpdate();
  });

  // Sync inline word-diff highlight toggle across mounted three-way panes without remounting
  let prevWordDiff = prefs().wordDiff ?? true;
  createEffect(() => {
    const enabled = prefs().wordDiff ?? true;
    if (enabled === prevWordDiff) return;
    prevWordDiff = enabled;
    const eff = setWordDiffEffect.of(enabled);
    leftView?.dispatch({ effects: eff });
    centerView?.dispatch({ effects: eff });
    rightView?.dispatch({ effects: eff });
  });

  const loadFile = async (filePath: string, force = false) => {
    const repo = activeRepoPath();
    if (!repo) return;
    const key = `${repo}::${filePath}`;
    if (!force && key === loadedFileKey) return;
    loadedFileKey = key;
    const token = ++loadSeq;

    try {
      const c = await ipc.getConflictContent(repo, filePath);
      if (token !== loadSeq) return;
      setContent(c);
      setDivergenceNotice(false);
      setResolveGuardOpen(false);
      setRawText(c.working || c.ours || c.theirs || "");

      if (c.isBinary) {
        destroyAllViews();
        setModel(null);
        setLiveRegions([]);
        setCenterText("");
        return;
      }

      const m = computeMergeModel({
        base: c.base,
        ours: c.ours,
        theirs: c.theirs,
        hasBase: c.hasBase,
        ignoreWhitespace: prefs().ignoreWhitespace,
        autoApplyNonConflicting: false,
      });
      setModel(m);
      setDivergenceNotice(hasWorkingDivergence(c.working, m));

      if (viewMode() === "three-way") {
        await mountThreeWayEditors(c, m, token);
      } else {
        await mountRawEditor(c.path, c.working || c.ours || c.theirs || "", token);
      }
    } catch (err) {
      handleError(err);
    }
  };

  // Load only when active repo or active conflict file actually changes (avoids clobbering edits on watcher refresh)
  createEffect(() => {
    const repo = activeRepoPath();
    const active = activeConflictFile();
    const first = conflictFiles()[0]?.path ?? null;
    const target = active || first;
    if (!repo || !target) {
      loadedFileKey = "";
      destroyAllViews();
      setContent(null);
      setModel(null);
      return;
    }
    if (!active && first) {
      setActiveConflictFile(first);
    }
    void loadFile(target);
  });

  // Rebuild 3-way model when ignoreWhitespace preference toggles
  let prevIgnoreWs = prefs().ignoreWhitespace;
  createEffect(() => {
    const ws = prefs().ignoreWhitespace;
    if (ws === prevIgnoreWs) return;
    prevIgnoreWs = ws;
    const c = content();
    if (!c || c.isBinary || viewMode() !== "three-way") return;
    const m = computeMergeModel({
      base: c.base,
      ours: c.ours,
      theirs: c.theirs,
      hasBase: c.hasBase,
      ignoreWhitespace: ws,
      autoApplyNonConflicting: false,
    });
    setModel(m);
    const token = ++loadSeq;
    void mountThreeWayEditors(c, m, token);
  });

  const hasUnsavedModeEdits = (mode: ViewMode): boolean => {
    const c = content();
    if (!c || c.isBinary) return false;
    if (mode === "three-way") {
      const m = model();
      if (!m) return false;
      if (centerText() !== m.initialCenterLines.join("\n")) return true;
      const regs = liveRegions();
      return regs.some((r, idx) => {
        const init = m.regions[idx];
        return init && r.status !== init.initialStatus;
      });
    }
    const initialRaw = c.working || c.ours || c.theirs || "";
    return rawText() !== initialRaw;
  };

  // Switch between 3-Way and Raw views cleanly (confirming before discarding edits)
  const switchViewMode = async (next: ViewMode) => {
    if (next === viewMode()) return;
    const c = content();
    if (c && !c.isBinary && hasUnsavedModeEdits(viewMode())) {
      const ok = await confirmDialog({
        title: t("switchViewDiscardTitle"),
        description:
          next === "raw"
            ? t("switchToRawDiscardDesc")
            : t("switchToThreeWayDiscardDesc"),
        confirmLabel: t("discardAndSwitch"),
        danger: true,
      });
      if (!ok) return;
    }

    setViewMode(next);
    if (!c || c.isBinary) return;

    const token = ++loadSeq;
    if (next === "raw") {
      destroyThreeWayViews();
      const text = c.working || c.ours || c.theirs || "";
      setRawText(text);
      await mountRawEditor(c.path, text, token);
    } else {
      destroyRawView();
      const m =
        model() ??
        computeMergeModel({
          base: c.base,
          ours: c.ours,
          theirs: c.theirs,
          hasBase: c.hasBase,
          ignoreWhitespace: prefs().ignoreWhitespace,
          autoApplyNonConflicting: false,
        });
      setModel(m);
      await mountThreeWayEditors(c, m, token);
    }
  };

  // Atomic per-region replacement inside CM6 (fully undoable via invertedEffects)
  const applyRegionAction = (regionId: number, action: RegionAction) => {
    if (!centerView || !centerRegionsField) return;
    const curRegs = centerView.state.field(centerRegionsField);
    const target = curRegs.find((r) => r.id === regionId);
    if (!target) return;

    const curLines = getLinesFromDoc(
      centerView.state.doc,
      target.startLine,
      target.endLine
    );
    const { lines: newLines, status: nextStatus } = computeRegionReplacement(
      target,
      action,
      curLines
    );
    const change = buildLineRangeChange(
      centerView.state.doc,
      target.startLine,
      target.endLine,
      newLines
    );
    const deltaLines = newLines.length - (target.endLine - target.startLine);
    const nextRegs = curRegs.map((r) => {
      if (r.id === regionId) {
        return {
          ...r,
          endLine: r.startLine + newLines.length,
          status: nextStatus,
        };
      }
      if (r.startLine >= target.endLine) {
        return {
          ...r,
          startLine: Math.max(0, r.startLine + deltaLines),
          endLine: Math.max(0, r.endLine + deltaLines),
        };
      }
      return r;
    });

    centerView.dispatch({
      ...(change ? { changes: change } : {}),
      effects: [
        replaceRegionsEffect.of(nextRegs),
        setActiveRegionEffect.of(regionId),
      ],
    });
    setActiveRegion(regionId);
  };

  const applyBatch = (
    predicate: (r: LiveRegion) => boolean,
    actionFor: (r: LiveRegion) => RegionAction
  ) => {
    if (!centerView || !centerRegionsField) return;
    const curRegs = centerView.state.field(centerRegionsField);
    const targets = curRegs.filter(predicate);
    if (targets.length === 0) return;

    const doc = centerView.state.doc;
    const targetMap = new Map(targets.map((r) => [r.id, r]));
    const deltas = new Map<number, number>();
    const nextStatusMap = new Map<number, LiveRegion["status"]>();
    const changes = [];

    for (const r of targets) {
      const curLines = getLinesFromDoc(doc, r.startLine, r.endLine);
      const { lines: newLines, status } = computeRegionReplacement(
        r,
        actionFor(r),
        curLines
      );
      const ch = buildLineRangeChange(doc, r.startLine, r.endLine, newLines);
      if (ch) changes.push(ch);
      deltas.set(r.id, newLines.length - (r.endLine - r.startLine));
      nextStatusMap.set(r.id, status);
    }

    let runningDelta = 0;
    const nextRegs = curRegs.map((r) => {
      const d = deltas.get(r.id);
      const start = r.startLine + runningDelta;
      if (targetMap.has(r.id) && d !== undefined) {
        const nextEnd = Math.max(start, r.endLine + runningDelta + d);
        runningDelta += d;
        return {
          ...r,
          startLine: start,
          endLine: nextEnd,
          status: nextStatusMap.get(r.id) ?? r.status,
        };
      }
      return {
        ...r,
        startLine: start,
        endLine: Math.max(start, r.endLine + runningDelta),
      };
    });

    centerView.dispatch({
      ...(changes.length > 0 ? { changes } : {}),
      effects: [replaceRegionsEffect.of(nextRegs)],
    });
  };

  const applyAllNonConflicting = () => {
    applyBatch(
      (r) => r.kind !== "equal" && r.kind !== "conflict" && r.status === "unresolved",
      (r) => (r.kind === "theirs-only" ? "accept-theirs" : "accept-ours")
    );
  };

  const resolveAllConflicts = (side: "ours" | "theirs") => {
    if (viewMode() === "raw") {
      let cur = rawText();
      const list = parseConflictBlocks(cur);
      for (let i = list.length - 1; i >= 0; i--) {
        const blk = list[i];
        const lines = splitLinesPreserve(cur).lines;
        const rep = side === "ours" ? blk.ours : blk.theirs;
        const repLines = rep.length === 0 ? [] : rep.split("\n");
        cur = [
          ...lines.slice(0, blk.startLine),
          ...repLines,
          ...lines.slice(blk.endLine + 1),
        ].join("\n");
      }
      setRawText(cur);
      if (rawView && !rawSyncingFromEditor) {
        rawView.dispatch({
          changes: { from: 0, to: rawView.state.doc.length, insert: cur },
        });
      }
      return;
    }

    // Only resolve true conflict blocks so the other side's non-conflicting
    // changes are never silently discarded. Use "Apply Non-conflicting" for
    // single-sided changes or "Use Whole" in the pane header to take a whole file.
    applyBatch(
      (r) => r.kind === "conflict" && r.status === "unresolved",
      () => (side === "ours" ? "accept-ours" : "accept-theirs")
    );
  };

  const useWholeSide = (side: "ours" | "theirs" | "base") => {
    const c = content();
    if (!c) return;
    const text = side === "ours" ? c.ours : side === "theirs" ? c.theirs : c.base;
    const { lines } = splitLinesPreserve(text);
    const normalized = lines.join("\n");

    if (viewMode() === "raw") {
      setRawText(normalized);
      rawView?.dispatch({
        changes: { from: 0, to: rawView.state.doc.length, insert: normalized },
      });
      return;
    }

    if (!centerView || !centerRegionsField) return;
    const status: LiveRegion["status"] =
      side === "ours"
        ? "resolved-ours"
        : side === "theirs"
        ? "resolved-theirs"
        : "resolved-base";
    const curRegs = centerView.state.field(centerRegionsField);
    const nextRegs = curRegs.map((r) => {
      if (r.kind === "equal") return r;
      const range =
        side === "ours"
          ? r.oursRange
          : side === "theirs"
          ? r.theirsRange
          : r.baseRange;
      return {
        ...r,
        startLine: range.start,
        endLine: range.end,
        status,
      };
    });
    centerView.dispatch({
      changes: { from: 0, to: centerView.state.doc.length, insert: normalized },
      effects: [replaceRegionsEffect.of(nextRegs)],
    });
  };

  const resetMerge = () => {
    const m = model();
    if (!m || !centerView || !centerRegionsField) return;
    const nextRegs = buildInitialLiveRegions(m.regions, "center");
    centerView.dispatch({
      changes: {
        from: 0,
        to: centerView.state.doc.length,
        insert: m.initialCenterLines.join("\n"),
      },
      effects: [
        replaceRegionsEffect.of(nextRegs),
        setActiveRegionEffect.of(m.conflictRegionIds[0] ?? null),
      ],
    });
    setActiveRegion(m.conflictRegionIds[0] ?? null, true);
  };

  const getExportText = (): string => {
    const c = content();
    const m = model();
    if (viewMode() === "raw") {
      return rawView ? rawView.state.doc.toString() : rawText();
    }
    const text = centerView ? centerView.state.doc.toString() : "";
    if (!c || !m) return text;
    if (text.length === 0) return "";
    const lines = text.split("\n");
    return joinLinesPreserve(lines, m.eol, m.hasTrailingNewline);
  };

  const commitResolved = async (deleteFile = false, keepWorkingBinary = false) => {
    const repo = activeRepoPath();
    const f = activeConflictFile();
    const c = content();
    if (!repo || !f || !c) return;

    setResolveGuardOpen(false);
    try {
      const payload = deleteFile || keepWorkingBinary ? null : getExportText();
      await ipc.resolveConflict(repo, f, payload, deleteFile);
      notify("success", `${t("resolvedTag")}: ${f}`);
      loadedFileKey = "";
      await refreshAllActiveRepo();
      const remaining = repoStatus()?.conflicted ?? [];
      if (remaining.length > 0) {
        setActiveConflictFile(remaining[0].path);
      } else {
        setActiveConflictFile(null);
        setContent(null);
        setConflictMaximized(false);
        setActiveView("changes");
      }
    } catch (err) {
      handleError(err);
    }
  };

  const markResolved = async (deleteFile = false, keepWorkingBinary = false) => {
    const c = content();
    if (!c) return;

    if (!deleteFile && !keepWorkingBinary && !c.isBinary) {
      const hasMarkers = remainingMarkers().length > 0;
      const hasPending =
        viewMode() === "raw"
          ? hasMarkers
          : totalUnresolved() > 0 || hasMarkers;
      if (hasPending) {
        setResolveGuardOpen(true);
        return;
      }
    }

    await commitResolved(deleteFile, keepWorkingBinary);
  };

  const jumpToLineInView = (view: EditorView | undefined, lineNumber: number) => {
    if (!view) return;
    const clamped = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
    const line = view.state.doc.line(clamped);
    view.dispatch({
      selection: { anchor: line.from, head: line.to },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    view.focus();
  };

  const jumpToFirstPending = () => {
    if (viewMode() === "raw") {
      const firstMarker = remainingMarkers()[0];
      if (firstMarker) jumpToLineInView(rawView, firstMarker.line);
      return;
    }
    const firstConflict = unresolvedConflicts()[0];
    const firstChange = unresolvedNonConflicting()[0];
    const target = firstConflict ?? firstChange;
    if (target) {
      setActiveRegion(target.id, true);
      return;
    }
    const firstMarker = remainingMarkers()[0];
    if (firstMarker) {
      jumpToLineInView(centerView, firstMarker.line);
    }
  };

  // Keyboard shortcuts (F7 / Shift+F7, Alt+Up/Down, Cmd/Ctrl+Enter)
  createEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && resolveGuardOpen()) {
        e.preventDefault();
        e.stopPropagation();
        setResolveGuardOpen(false);
        return;
      }
      if (e.key === "F7") {
        e.preventDefault();
        jumpChange(e.shiftKey ? -1 : 1);
      } else if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        jumpChange(e.key === "ArrowDown" ? 1 : -1);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void markResolved(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  const handleUndo = () => {
    const v = viewMode() === "raw" ? rawView : centerView;
    if (v) undo(v);
  };

  const handleRedo = () => {
    const v = viewMode() === "raw" ? rawView : centerView;
    if (v) redo(v);
  };

  const splitFileName = (p: string) => {
    const idx = p.lastIndexOf("/");
    if (idx < 0) return { name: p, dir: "" };
    return { name: p.slice(idx + 1), dir: p.slice(0, idx) };
  };

  const isRebase = () => opState().kind === "rebase";

  return (
    <div ref={conflictRootRef} class="relative flex h-full overflow-hidden">
      {/* Left: Smoothly collapsible conflicted file list */}
      <div
        class={`conflict-filelist-shell flex h-full ${
          fileListPhase() === "opening"
            ? "slide-left-opening"
            : fileListPhase() === "closing"
            ? "slide-left-closing"
            : ""
        }`}
        style={{
          width: `${layout.conflictFileListWidth}px`,
          "max-width": "40%",
          display: fileListPhase() === "closed" ? "none" : undefined,
        }}
        aria-hidden={fileListPhase() === "closed" || fileListPhase() === "closing"}
      >
        <div class="glass-content flex flex-1 min-w-0 flex-col overflow-hidden rounded-xl p-2">
          <div class="mb-2 flex items-center justify-between px-1">
            <div
              class="flex items-center gap-1.5 text-[12px] font-semibold"
              style={{ color: "var(--danger)" }}
            >
              <AlertTriangle size={14} />
              <span>
                {t("conflicts")} ({conflictFiles().length})
              </span>
            </div>
            <button
              class="rounded p-1 text-[var(--text-muted)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              title={t("collapseFiles")}
              onClick={() => setFileListCollapsed(true)}
            >
              <PanelLeftClose size={13} />
            </button>
          </div>
          <div class="flex-1 space-y-1 overflow-y-auto">
            <For each={conflictFiles()}>
              {(f) => {
                const parts = () => splitFileName(f.path);
                const stats = () => fileStats()[f.path];
                const isSelected = () => activeConflictFile() === f.path;
                return (
                  <div
                    class="flex flex-col gap-0.5 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                    style={{
                      background: isSelected() ? "var(--danger-soft)" : undefined,
                      outline: isSelected() ? "1px solid var(--conflict-border)" : "none",
                    }}
                    onClick={() => setActiveConflictFile(f.path)}
                  >
                    <div class="flex items-center gap-1.5">
                      <span
                        class="shrink-0 rounded px-1 font-mono text-[10px] font-bold"
                        style={{
                          background: "var(--danger-soft)",
                          color: "var(--danger)",
                        }}
                      >
                        {f.conflictCode || "UU"}
                      </span>
                      <span class="flex-1 truncate font-medium" title={f.path}>
                        {parts().name}
                      </span>
                      <Show when={stats()}>
                        {(st) => {
                          const pendingTotal = () =>
                            st().unresolvedConflicts + st().unresolvedChanges;
                          return (
                            <span
                              class="shrink-0 rounded-full px-1.5 text-[10px] font-semibold"
                              style={{
                                background:
                                  st().unresolvedConflicts > 0
                                    ? "var(--conflict-bg-active)"
                                    : st().unresolvedChanges > 0
                                    ? "var(--ours-bg-active)"
                                    : "var(--resolved-bg)",
                                color:
                                  st().unresolvedConflicts > 0
                                    ? "var(--conflict-solid)"
                                    : st().unresolvedChanges > 0
                                    ? "var(--ours-solid)"
                                    : "var(--resolved-solid)",
                              }}
                            >
                              {pendingTotal() > 0 ? pendingTotal() : "✓"}
                            </span>
                          );
                        }}
                      </Show>
                    </div>
                    <Show when={parts().dir}>
                      <span class="truncate pl-6 text-[10px] text-[var(--text-muted)]">
                        {parts().dir}
                      </span>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
      </div>

      <Show when={fileListPhase() === "open" || fileListPhase() === "opening"}>
        <ResizeHandle
          orientation="vertical"
          variant="gap"
          title={t("resizeWidthHint")}
          onDragStart={() => {
            startFileListWidth = layout.conflictFileListWidth;
          }}
          onDrag={(dx) => {
            updateLayout("conflictFileListWidth", clampFileListWidth(startFileListWidth + dx));
            scheduleGeometryUpdate();
          }}
          onDragEnd={() => {
            persistLayout();
            scheduleGeometryUpdate();
          }}
          onStep={(step) => {
            updateLayout(
              "conflictFileListWidth",
              clampFileListWidth(layout.conflictFileListWidth + step),
              true
            );
            scheduleGeometryUpdate();
          }}
          onReset={() => {
            resetLayoutKey("conflictFileListWidth");
            scheduleGeometryUpdate();
          }}
        />
      </Show>

      {/* Right: IntelliJ IDEA-style 3-Way Merge Workbench */}
      <div
        class={`glass-content conflict-workbench flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl ${
          conflictMaximized() ? "maximized" : ""
        }`}
      >
        <Show
          when={content()}
          fallback={
            <div class="flex flex-1 flex-col items-center justify-center gap-2 text-[var(--text-muted)]">
              <CheckCircle2 size={28} style={{ color: "var(--success)" }} />
              <span>{t("noActiveConflicts")}</span>
            </div>
          }
        >
          {(c) => (
            <>
              {/* Top Toolbar */}
              <div
                class="flex h-10 shrink-0 items-center justify-between gap-2 border-b px-2.5 text-[12px]"
                style={{ "border-color": "var(--divider)" }}
              >
                <div class="flex min-w-0 items-center gap-2">
                  <Show when={fileListCollapsed()}>
                    <button
                      class="glass-btn !py-0.5 !px-1.5"
                      title={t("expandFiles")}
                      onClick={() => setFileListCollapsed(false)}
                    >
                      <PanelLeftOpen size={13} />
                    </button>
                  </Show>
                  <GitMerge size={14} style={{ color: "var(--accent)" }} class="shrink-0" />
                  <span class="truncate font-mono font-semibold" title={c().path}>
                    {c().path}
                  </span>
                  <span
                    class="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold"
                    style={{
                      background: "var(--warning-soft)",
                      color: "var(--warning)",
                    }}
                  >
                    {c().conflictCode}
                  </span>

                  <Show when={!c().isBinary}>
                    <Show
                      when={viewMode() === "three-way"}
                      fallback={
                        <button
                          type="button"
                          class="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold cursor-pointer"
                          style={{
                            background:
                              remainingMarkers().length > 0
                                ? "var(--danger-soft)"
                                : "var(--success-soft)",
                            color:
                              remainingMarkers().length > 0
                                ? "var(--danger)"
                                : "var(--success)",
                          }}
                          onClick={jumpToFirstPending}
                        >
                          {remainingMarkers().length > 0
                            ? `${remainingMarkers().length} ${t("conflictMarkersTag")}`
                            : t("allChangesHandled")}
                        </button>
                      }
                    >
                      <Show when={unresolvedConflicts().length > 0}>
                        <span
                          class="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            background: "var(--danger-soft)",
                            color: "var(--danger)",
                          }}
                        >
                          {unresolvedConflicts().length}/{conflictRegions().length}{" "}
                          {t("conflictLabel")}
                        </span>
                      </Show>
                      <Show when={unresolvedNonConflicting().length > 0}>
                        <span
                          class="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            background: "var(--ours-bg)",
                            color: "var(--ours-solid)",
                          }}
                        >
                          {unresolvedNonConflicting().length} {t("nonConflictingTag")}
                        </span>
                      </Show>
                      <Show when={remainingMarkers().length > 0}>
                        <button
                          type="button"
                          class="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold cursor-pointer"
                          style={{
                            background: "var(--danger-soft)",
                            color: "var(--danger)",
                          }}
                          onClick={() => {
                            const first = remainingMarkers()[0];
                            if (first) jumpToLineInView(centerView, first.line);
                          }}
                        >
                          {remainingMarkers().length} {t("conflictMarkersTag")}
                        </button>
                      </Show>
                      <Show when={totalUnresolved() === 0 && remainingMarkers().length === 0}>
                        <span
                          class="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            background: "var(--success-soft)",
                            color: "var(--success)",
                          }}
                        >
                          {t("allChangesHandled")}
                        </span>
                      </Show>
                    </Show>
                  </Show>
                </div>

                {/* Toolbar controls */}
                <div class="flex shrink-0 items-center gap-1">
                  <Show when={!c().isBinary && viewMode() === "three-way"}>
                    <button
                      class="glass-btn !py-0.5 !px-1.5"
                      onClick={() => jumpChange(-1)}
                      title={`${t("prevChange")} (⇧F7)`}
                      disabled={totalUnresolved() === 0}
                    >
                      <ChevronUp size={13} />
                    </button>
                    <button
                      class="glass-btn !py-0.5 !px-1.5"
                      onClick={() => jumpChange(1)}
                      title={`${t("nextChange")} (F7)`}
                      disabled={totalUnresolved() === 0}
                    >
                      <ChevronDown size={13} />
                    </button>

                    <div class="mx-0.5 h-4 w-[1px]" style={{ background: "var(--divider)" }} />

                    <button
                      class="glass-btn !py-0.5 !px-2 text-[11px]"
                      onClick={applyAllNonConflicting}
                      disabled={unresolvedNonConflicting().length === 0}
                      title={t("applyNonConflicting")}
                    >
                      <Wand2 size={11} />
                      <span>
                        {t("applyNonConflicting")}
                        {unresolvedNonConflicting().length > 0
                          ? ` (${unresolvedNonConflicting().length})`
                          : ""}
                      </span>
                    </button>
                  </Show>

                  <Show when={!c().isBinary}>
                    <button
                      class="glass-btn !py-0.5 !px-2 text-[11px]"
                      onClick={() => resolveAllConflicts("ours")}
                      disabled={
                        viewMode() === "three-way" && unresolvedConflicts().length === 0
                      }
                      title={t("acceptAllConflictsOursTooltip")}
                    >
                      <ChevronsRight size={11} />
                      <span>{t("acceptAllOurs")}</span>
                    </button>
                    <button
                      class="glass-btn !py-0.5 !px-2 text-[11px]"
                      onClick={() => resolveAllConflicts("theirs")}
                      disabled={
                        viewMode() === "three-way" && unresolvedConflicts().length === 0
                      }
                      title={t("acceptAllConflictsTheirsTooltip")}
                    >
                      <ChevronsLeft size={11} />
                      <span>{t("acceptAllTheirs")}</span>
                    </button>

                    <div class="mx-0.5 h-4 w-[1px]" style={{ background: "var(--divider)" }} />

                    <button
                      class="glass-btn !py-0.5 !px-1.5"
                      onClick={handleUndo}
                      title={`${t("undo")} (⌘Z)`}
                    >
                      <Undo2 size={12} />
                    </button>
                    <button
                      class="glass-btn !py-0.5 !px-1.5"
                      onClick={handleRedo}
                      title={`${t("redo")} (⌘⇧Z)`}
                    >
                      <Redo2 size={12} />
                    </button>

                    <button
                      class={`glass-btn !py-0.5 !px-1.5 text-[11px] ${
                        (prefs().wordDiff ?? true) ? "!border-[var(--accent)]" : ""
                      }`}
                      onClick={() =>
                        void updatePrefs({ wordDiff: !(prefs().wordDiff ?? true) })
                      }
                      title={t("wordDiff")}
                    >
                      <Highlighter size={11} />
                      <span>{t("wordDiffShort")}</span>
                    </button>

                    <button
                      class={`glass-btn !py-0.5 !px-1.5 text-[11px] ${
                        prefs().ignoreWhitespace ? "!border-[var(--accent)]" : ""
                      }`}
                      onClick={() =>
                        void updatePrefs({ ignoreWhitespace: !prefs().ignoreWhitespace })
                      }
                      title={t("ignoreWhitespace")}
                    >
                      <Eye size={11} />
                      <span>{t("ignoreWhitespaceShort")}</span>
                    </button>
                  </Show>

                  <Show when={!c().isBinary && c().hasBase}>
                    <button
                      class={`glass-btn !py-0.5 !px-2 text-[11px] ${
                        showBase() ? "!border-[var(--accent)]" : ""
                      }`}
                      onClick={() => setShowBase((v) => !v)}
                      title={t("baseAncestor")}
                    >
                      <span>{t("showBase")}</span>
                    </button>
                  </Show>

                  <Show when={!c().isBinary}>
                    <button
                      class={`glass-btn !py-0.5 !px-2 text-[11px] ${
                        viewMode() === "raw" ? "!border-[var(--accent)]" : ""
                      }`}
                      onClick={() =>
                        void switchViewMode(viewMode() === "raw" ? "three-way" : "raw")
                      }
                    >
                      {viewMode() === "raw" ? <Columns3 size={11} /> : <Code2 size={11} />}
                      <span>
                        {viewMode() === "raw" ? t("threeWayView") : t("rawMarkers")}
                      </span>
                    </button>
                  </Show>

                  <Show when={!c().isBinary && viewMode() === "three-way"}>
                    <button
                      class="glass-btn !py-0.5 !px-1.5"
                      onClick={resetMerge}
                      title={t("resetMerge")}
                    >
                      <RotateCcw size={12} />
                    </button>
                  </Show>

                  <button
                    class="glass-btn !py-0.5 !px-1.5"
                    title={t("externalMergetool")}
                    onClick={() => {
                      const repo = activeRepoPath();
                      if (repo) {
                        void ipc.openExternalMergetool(repo, c().path).catch(handleError);
                      }
                    }}
                  >
                    <ExternalLink size={12} />
                  </button>

                  <button
                    class={`glass-btn !py-0.5 !px-1.5 ${
                      conflictMaximized() ? "!border-[var(--accent)]" : ""
                    }`}
                    title={conflictMaximized() ? t("restoreView") : t("maximizeView")}
                    onClick={() => {
                      setConflictMaximized((v) => !v);
                      requestAnimationFrame(() => scheduleGeometryUpdate());
                    }}
                  >
                    {conflictMaximized() ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  </button>
                </div>
              </div>

              {/* Optional rebase direction hint */}
              <Show when={isRebase() && !c().isBinary}>
                <div
                  class="banner-enter flex shrink-0 items-center gap-2 border-b px-3 py-1 text-[11px]"
                  style={{
                    background: "var(--accent-soft)",
                    color: "var(--accent-strong)",
                    "border-color": "var(--divider)",
                  }}
                >
                  <AlertTriangle size={12} />
                  <span>{t("rebaseDirectionHint")}</span>
                </div>
              </Show>

              {/* Coarse diff budget fallback warning */}
              <Show when={model()?.diffTruncated && viewMode() === "three-way" && !c().isBinary}>
                <div
                  class="banner-enter flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-[11px]"
                  style={{
                    background: "var(--warning-soft)",
                    color: "var(--warning)",
                    "border-color": "var(--divider)",
                  }}
                >
                  <AlertTriangle size={12} class="shrink-0" />
                  <span>{t("diffTruncatedNotice")}</span>
                </div>
              </Show>

              {/* Non-destructive working-file divergence notice */}
              <Show when={divergenceNotice() && viewMode() === "three-way" && !c().isBinary}>
                <div
                  class="banner-enter flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
                  style={{
                    background: "var(--warning-soft)",
                    color: "var(--warning)",
                    "border-color": "var(--divider)",
                  }}
                >
                  <span class="flex items-center gap-1.5">
                    <AlertTriangle size={12} />
                    {t("workingDiffersNotice")}
                  </span>
                  <div class="flex shrink-0 items-center gap-1.5">
                    <button
                      class="underline cursor-pointer font-medium"
                      onClick={() => void switchViewMode("raw")}
                    >
                      {t("loadWorkingFile")}
                    </button>
                    <button
                      class="rounded p-0.5 hover:bg-black/10 cursor-pointer"
                      title={t("dismiss")}
                      onClick={() => setDivergenceNotice(false)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              </Show>

              {/* Binary Conflict State */}
              <Show when={c().isBinary}>
                <div class="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
                  <AlertTriangle size={36} style={{ color: "var(--warning)" }} />
                  <div class="space-y-1">
                    <div class="text-[14px] font-semibold">{t("binaryConflict")}</div>
                    <div class="text-[12px] text-[var(--text-muted)]">
                      {c().path} ({c().conflictCode})
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center justify-center gap-2 text-[12px]">
                    <span class="rounded-lg border px-3 py-1.5" style={{ "border-color": "var(--divider)" }}>
                      {t("yoursLocal")} ({c().oursLabel}): {c().hasOurs ? "✓" : t("conflictDeletedBadge")}
                    </span>
                    <span class="rounded-lg border px-3 py-1.5" style={{ "border-color": "var(--divider)" }}>
                      {t("baseAncestor")}: {c().hasBase ? "✓" : "—"}
                    </span>
                    <span class="rounded-lg border px-3 py-1.5" style={{ "border-color": "var(--divider)" }}>
                      {t("theirsIncoming")} ({c().theirsLabel}): {c().hasTheirs ? "✓" : t("conflictDeletedBadge")}
                    </span>
                  </div>
                  <div class="flex items-center gap-2">
                    <button
                      class="glass-btn"
                      onClick={() => {
                        const repo = activeRepoPath();
                        if (repo) {
                          void ipc.openExternalMergetool(repo, c().path).catch(handleError);
                        }
                      }}
                    >
                      <ExternalLink size={13} />
                      <span>{t("externalMergetool")}</span>
                    </button>
                    <button
                      class="glass-btn glass-btn-danger"
                      onClick={() => void markResolved(true)}
                    >
                      <Trash2 size={13} />
                      <span>{t("deleteFile")}</span>
                    </button>
                    <button
                      class="glass-btn glass-btn-primary"
                      onClick={() => void markResolved(false, true)}
                    >
                      <Check size={13} />
                      <span>{t("markResolved")}</span>
                    </button>
                  </div>
                </div>
              </Show>

              {/* Text Conflict Views */}
              <Show when={!c().isBinary}>
                {/* Active Conflict Quick Action Strip (3-way mode) */}
                <Show when={viewMode() === "three-way" && activeRegion()}>
                  {(r) => (
                    <Show when={r().kind !== "equal"}>
                      <div
                        class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
                        style={{
                          "border-color": "var(--divider)",
                          background:
                            r().kind === "conflict" && r().status === "unresolved"
                              ? "var(--conflict-bg)"
                              : "var(--diff-hunk-bg)",
                        }}
                      >
                        <div class="flex items-center gap-2">
                          <span
                            class="font-semibold"
                            style={{
                              color:
                                r().kind === "conflict" && r().status === "unresolved"
                                  ? "var(--conflict-solid)"
                                  : "var(--text-primary)",
                            }}
                          >
                            {r().kind === "conflict"
                              ? `${t("conflictLabel")} #${activeConflictIndex() + 1} / ${conflictRegions().length}`
                              : r().kind === "ours-only"
                              ? `${t("changeLabel")} #${activeChangeIndex() + 1} / ${allChangeRegions().length} · ${t("yoursLocal")}`
                              : r().kind === "theirs-only"
                              ? `${t("changeLabel")} #${activeChangeIndex() + 1} / ${allChangeRegions().length} · ${t("theirsIncoming")}`
                              : `${t("changeLabel")} #${activeChangeIndex() + 1} / ${allChangeRegions().length} · ${t("nonConflictingTag")}`}
                          </span>
                          <span class="font-mono text-[10.5px] text-[var(--text-muted)]">
                            ({t("linesRange")} {r().startLine + 1}–{Math.max(r().startLine + 1, r().endLine)})
                          </span>
                          <Show when={r().status !== "unresolved"}>
                            <span
                              class="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                background:
                                  r().status === "ignored"
                                    ? "var(--ignored-bg)"
                                    : r().status === "manual"
                                    ? "var(--manual-bg)"
                                    : "var(--resolved-bg)",
                                color:
                                  r().status === "ignored"
                                    ? "var(--ignored-solid)"
                                    : r().status === "manual"
                                    ? "var(--manual-solid)"
                                    : "var(--resolved-solid)",
                              }}
                            >
                              {r().status === "ignored"
                                ? t("ignoredTag")
                                : r().status === "manual"
                                ? t("manualTag")
                                : t("resolvedTag")}
                            </span>
                          </Show>
                        </div>

                        <div class="flex flex-wrap items-center gap-1">
                          <button
                            class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                            onClick={() => applyRegionAction(r().id, "accept-ours")}
                          >
                            {t("acceptOurs")}
                          </button>
                          <button
                            class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                            onClick={() => applyRegionAction(r().id, "accept-theirs")}
                          >
                            {t("acceptTheirs")}
                          </button>
                          <Show when={r().kind === "conflict"}>
                            <button
                              class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                              onClick={() => applyRegionAction(r().id, "both-ot")}
                            >
                              {t("bothOrderOT")}
                            </button>
                            <button
                              class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                              onClick={() => applyRegionAction(r().id, "both-to")}
                            >
                              {t("bothOrderTO")}
                            </button>
                            <Show when={c().hasBase}>
                              <button
                                class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                                onClick={() => applyRegionAction(r().id, "accept-base")}
                              >
                                {t("acceptBase")}
                              </button>
                            </Show>
                          </Show>
                          <button
                            class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                            onClick={() =>
                              applyRegionAction(
                                r().id,
                                r().kind === "theirs-only"
                                  ? "ignore-theirs"
                                  : "ignore-ours"
                              )
                            }
                          >
                            {t("ignoreChunk")}
                          </button>
                        </div>
                      </div>
                    </Show>
                  )}
                </Show>

                {/* 3-Way Horizontal Merge Area + Collapsible Base Drawer */}
                <div ref={mergeAreaRef} class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
                <Show when={viewMode() === "three-way"}>
                  {/* Delete/Modify notice bar */}
                  <Show when={!c().hasOurs || !c().hasTheirs}>
                    <div
                      class="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-[11.5px]"
                      style={{
                        background: "var(--danger-soft)",
                        color: "var(--danger)",
                        "border-color": "var(--divider)",
                      }}
                    >
                      <span>
                        {!c().hasOurs && !c().hasTheirs
                          ? t("deletedInBoth")
                          : !c().hasOurs
                          ? t("deletedInOurs")
                          : t("deletedInTheirs")}
                      </span>
                      <div class="flex items-center gap-1.5">
                        <Show when={c().hasOurs}>
                          <button
                            class="glass-btn !py-0.5 !px-2 text-[11px]"
                            onClick={() => useWholeSide("ours")}
                          >
                            {t("keepFile")} ({t("conflictLegendOurs")})
                          </button>
                        </Show>
                        <Show when={c().hasTheirs}>
                          <button
                            class="glass-btn !py-0.5 !px-2 text-[11px]"
                            onClick={() => useWholeSide("theirs")}
                          >
                            {t("keepFile")} ({t("conflictLegendTheirs")})
                          </button>
                        </Show>
                        <button
                          class="glass-btn glass-btn-danger !py-0.5 !px-2 text-[11px]"
                          onClick={() => void markResolved(true)}
                        >
                          <Trash2 size={11} />
                          <span>{t("deleteFile")}</span>
                        </button>
                      </div>
                    </div>
                  </Show>

                  {/* 3-Pane Headers */}
                  <div
                    class="flex shrink-0 border-b text-[11px] font-semibold"
                    style={{ "border-color": "var(--divider)" }}
                  >
                    <div
                      class="flex min-w-0 items-center justify-between gap-2 px-2.5 py-1"
                      style={{
                        flex: `${paneWeights()[0]} 1 0%`,
                        background: "var(--ours-bg)",
                        color: "var(--ours-solid)",
                      }}
                    >
                      <span class="truncate">
                        {t("yoursLocal")} ({c().oursLabel})
                      </span>
                      <Show when={c().hasOurs}>
                        <button
                          class="shrink-0 underline text-[10.5px] font-normal cursor-pointer hover:opacity-80"
                          onClick={() => useWholeSide("ours")}
                        >
                          {t("useWhole")}
                        </button>
                      </Show>
                    </div>
                    <div
                      class="w-[6px] shrink-0 cursor-col-resize transition-colors hover:bg-[var(--accent-soft)]"
                      style={{
                        background:
                          resizingDivider() === "left" ? "var(--accent-soft)" : undefined,
                      }}
                      title={t("resetPaneWidths")}
                      onPointerDown={(e) => startPaneResize("left", e)}
                      onDblClick={resetPaneWeights}
                    />
                    <div
                      class="w-[52px] shrink-0"
                      style={{
                        "border-left": "1px solid var(--divider)",
                        "border-right": "1px solid var(--divider)",
                      }}
                    />
                    <div
                      class="flex min-w-0 items-center justify-between gap-2 px-2.5 py-1"
                      style={{
                        flex: `${paneWeights()[1]} 1 0%`,
                        background: "var(--glass-pill-bg)",
                        color: "var(--text-primary)",
                      }}
                    >
                      <span>{t("resultPane")}</span>
                      <span
                        class="truncate text-[10.5px] font-normal"
                        style={{
                          color:
                            unresolvedConflicts().length > 0 || remainingMarkers().length > 0
                              ? "var(--conflict-solid)"
                              : unresolvedNonConflicting().length > 0
                              ? "var(--ours-solid)"
                              : "var(--resolved-solid)",
                        }}
                      >
                        {remainingMarkers().length > 0
                          ? `${remainingMarkers().length} ${t("conflictMarkersTag")}`
                          : totalUnresolved() > 0
                          ? `${totalUnresolved()} ${t("pendingChanges")}`
                          : t("allChangesHandled")}
                      </span>
                    </div>
                    <div
                      class="w-[52px] shrink-0"
                      style={{
                        "border-left": "1px solid var(--divider)",
                        "border-right": "1px solid var(--divider)",
                      }}
                    />
                    <div
                      class="w-[6px] shrink-0 cursor-col-resize transition-colors hover:bg-[var(--accent-soft)]"
                      style={{
                        background:
                          resizingDivider() === "right" ? "var(--accent-soft)" : undefined,
                      }}
                      title={t("resetPaneWidths")}
                      onPointerDown={(e) => startPaneResize("right", e)}
                      onDblClick={resetPaneWeights}
                    />
                    <div
                      class="flex min-w-0 items-center justify-between gap-2 px-2.5 py-1"
                      style={{
                        flex: `${paneWeights()[2]} 1 0%`,
                        background: "var(--theirs-bg)",
                        color: "var(--theirs-solid)",
                      }}
                    >
                      <span class="truncate">
                        {t("theirsIncoming")} ({c().theirsLabel})
                      </span>
                      <Show when={c().hasTheirs}>
                        <button
                          class="shrink-0 underline text-[10.5px] font-normal cursor-pointer hover:opacity-80"
                          onClick={() => useWholeSide("theirs")}
                        >
                          {t("useWhole")}
                        </button>
                      </Show>
                    </div>
                    <div
                      class="w-3 shrink-0"
                      style={{ "border-left": "1px solid var(--divider)" }}
                    />
                  </div>

                  {/* 5-Column Panes + Resizable Splitters + Overview Ruler */}
                  <div
                    ref={mergeContainer}
                    class="flex min-h-0 flex-1 overflow-hidden"
                  >
                    <div
                      class="relative min-w-0 overflow-hidden"
                      style={{ flex: `${paneWeights()[0]} 1 0%` }}
                    >
                      <Show when={!c().hasOurs}>
                        <div class="absolute inset-0 z-10 flex items-center justify-center bg-black/5 text-[12px] text-[var(--text-muted)] pointer-events-none">
                          {t("deletedInOurs")}
                        </div>
                      </Show>
                      <div ref={leftHost} class="h-full w-full" />
                    </div>

                    <div
                      class="group relative w-[6px] shrink-0 cursor-col-resize flex items-center justify-center"
                      title={t("resetPaneWidths")}
                      onPointerDown={(e) => startPaneResize("left", e)}
                      onDblClick={resetPaneWeights}
                    >
                      <div
                        class="h-full w-[2px] rounded-full transition-colors group-hover:bg-[var(--accent)]"
                        style={{
                          background:
                            resizingDivider() === "left" ? "var(--accent)" : "transparent",
                        }}
                      />
                    </div>

                    <MergeGutter
                      side="left"
                      height={paneHeight()}
                      items={leftGutterItems}
                      activeRegionId={activeRegionId()}
                      onAction={applyRegionAction}
                      onSelect={(id) => setActiveRegion(id, true)}
                    />

                    <div
                      class="relative min-w-0 overflow-hidden"
                      style={{ flex: `${paneWeights()[1]} 1 0%` }}
                    >
                      <div ref={centerHost} class="h-full w-full" />
                    </div>

                    <MergeGutter
                      side="right"
                      height={paneHeight()}
                      items={rightGutterItems}
                      activeRegionId={activeRegionId()}
                      onAction={applyRegionAction}
                      onSelect={(id) => setActiveRegion(id, true)}
                    />

                    <div
                      class="group relative w-[6px] shrink-0 cursor-col-resize flex items-center justify-center"
                      title={t("resetPaneWidths")}
                      onPointerDown={(e) => startPaneResize("right", e)}
                      onDblClick={resetPaneWeights}
                    >
                      <div
                        class="h-full w-[2px] rounded-full transition-colors group-hover:bg-[var(--accent)]"
                        style={{
                          background:
                            resizingDivider() === "right" ? "var(--accent)" : "transparent",
                        }}
                      />
                    </div>

                    <div
                      class="relative min-w-0 overflow-hidden"
                      style={{ flex: `${paneWeights()[2]} 1 0%` }}
                    >
                      <Show when={!c().hasTheirs}>
                        <div class="absolute inset-0 z-10 flex items-center justify-center bg-black/5 text-[12px] text-[var(--text-muted)] pointer-events-none">
                          {t("deletedInTheirs")}
                        </div>
                      </Show>
                      <div ref={rightHost} class="h-full w-full" />
                    </div>

                    <OverviewRuler
                      regions={liveRegions()}
                      totalLines={centerLineCount()}
                      activeRegionId={activeRegionId()}
                      onJump={(id) => setActiveRegion(id, true)}
                    />
                  </div>
                </Show>

                {/* Raw Conflict Markers Editor (fallback / toggle) */}
                <Show when={viewMode() === "raw"}>
                  <div
                    class="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1 text-[11px]"
                    style={{
                      background: "var(--diff-hunk-bg)",
                      color: "var(--text-secondary)",
                      "border-color": "var(--divider)",
                    }}
                  >
                    <span>{t("rawMarkersHint")}</span>
                    <button
                      class="underline text-[var(--accent)] cursor-pointer"
                      onClick={() => void switchViewMode("three-way")}
                    >
                      {t("threeWayView")}
                    </button>
                  </div>
                  <div class="relative min-h-0 flex-1 overflow-hidden">
                    <div ref={rawHost} class="h-full w-full" />
                  </div>
                </Show>

                {/* Smoothly Collapsible & Resizable Base Ancestor Drawer */}
                <Show when={c().hasBase && baseDrawerPhase() !== "closed"}>
                  <div
                    class={`drawer-bottom-shell flex shrink-0 flex-col ${
                      baseDrawerPhase() === "opening"
                        ? "slide-bottom-opening"
                        : baseDrawerPhase() === "closing"
                        ? "slide-bottom-closing"
                        : ""
                    }`}
                    style={{
                      height: `${(layout.conflictBaseDrawerRatio * 100).toFixed(2)}%`,
                      "max-height": "65%",
                      background: "var(--glass-content-bg)",
                    }}
                  >
                    <ResizeHandle
                      orientation="horizontal"
                      variant="inline"
                      title={t("resizeHeightHint")}
                      onDragStart={() => {
                        startBaseRatio = layout.conflictBaseDrawerRatio;
                        startMergeAreaHeight = Math.max(260, mergeAreaRef?.clientHeight ?? 480);
                      }}
                      onDrag={(dy) => {
                        updateLayout(
                          "conflictBaseDrawerRatio",
                          clampBaseDrawerRatio(startBaseRatio - dy / startMergeAreaHeight)
                        );
                        scheduleGeometryUpdate();
                      }}
                      onDragEnd={() => {
                        persistLayout();
                        scheduleGeometryUpdate();
                      }}
                      onStep={(step) => {
                        const h = Math.max(260, mergeAreaRef?.clientHeight ?? 480);
                        updateLayout(
                          "conflictBaseDrawerRatio",
                          clampBaseDrawerRatio(layout.conflictBaseDrawerRatio - step / h),
                          true
                        );
                        scheduleGeometryUpdate();
                      }}
                      onReset={() => {
                        resetLayoutKey("conflictBaseDrawerRatio");
                        scheduleGeometryUpdate();
                      }}
                    />
                    <div
                      class="flex shrink-0 items-center justify-between px-2.5 py-1 text-[11px] font-semibold"
                      style={{
                        background: "var(--glass-pill-bg)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      <span>{t("baseAncestor")} (:1:)</span>
                      <div class="flex items-center gap-2">
                        <button
                          class="underline text-[10.5px] font-normal cursor-pointer"
                          onClick={() => useWholeSide("base")}
                        >
                          {t("useWhole")}
                        </button>
                        <button
                          class="rounded p-0.5 hover:bg-black/10 cursor-pointer"
                          onClick={() => setShowBase(false)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                    <div class="relative min-h-0 flex-1 overflow-hidden">
                      <div ref={baseHost} class="h-full w-full" />
                    </div>
                  </div>
                </Show>
                </div>

                {/* Bottom IntelliJ-style Action Bar */}
                <div
                  class="flex h-10 shrink-0 items-center justify-between gap-2 border-t px-3 text-[11px]"
                  style={{ "border-color": "var(--divider)" }}
                >
                  <div class="flex min-w-0 items-center gap-3 text-[var(--text-muted)]">
                    <span class="flex items-center gap-1">
                      <span
                        class="inline-block h-2 w-2 rounded-full"
                        style={{ background: "var(--conflict-solid)" }}
                      />
                      {t("conflictLegendConflict")}
                    </span>
                    <span class="flex items-center gap-1">
                      <span
                        class="inline-block h-2 w-2 rounded-full"
                        style={{ background: "var(--ours-solid)" }}
                      />
                      {t("conflictLegendOurs")}
                    </span>
                    <span class="flex items-center gap-1">
                      <span
                        class="inline-block h-2 w-2 rounded-full"
                        style={{ background: "var(--theirs-solid)" }}
                      />
                      {t("conflictLegendTheirs")}
                    </span>
                    <span class="flex items-center gap-1">
                      <span
                        class="inline-block h-2 w-2 rounded-full"
                        style={{ background: "var(--resolved-solid)" }}
                      />
                      {t("conflictLegendResolved")}
                    </span>
                    <span class="hidden truncate xl:inline opacity-75">
                      {t("shortcutHint")}
                    </span>
                  </div>

                  <div class="flex shrink-0 items-center gap-1.5">
                    <Show when={c().conflictCode.includes("D")}>
                      <button
                        class="glass-btn glass-btn-danger !py-1 !px-2.5 text-[11.5px]"
                        onClick={() => void markResolved(true)}
                      >
                        <Trash2 size={12} />
                        <span>{t("deleteFile")}</span>
                      </button>
                    </Show>
                    <button
                      class="glass-btn glass-btn-primary !py-1 !px-3 text-[11.5px] font-medium"
                      onClick={() => void markResolved(false)}
                    >
                      <Check size={12} />
                      <span>{t("applyAndResolve")}</span>
                    </button>
                  </div>
                </div>
              </Show>
            </>
          )}
        </Show>
      </div>

      {/* Liquid Glass Resolve Guard Modal */}
      <Show when={resolveGuardOpen()}>
        <div
          class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/42 p-4"
          onClick={() => setResolveGuardOpen(false)}
        >
          <div
            class="modal-card glass-float glass-refract-rim w-full max-w-md rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="flex items-start gap-3">
              <div
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: "var(--warning-soft)",
                  color: "var(--warning)",
                }}
              >
                <AlertTriangle size={18} />
              </div>
              <div class="min-w-0 flex-1 space-y-2">
                <h3 class="text-[14px] font-semibold">
                  {t("resolveGuardTitle")}
                </h3>
                <div class="space-y-1.5 text-[12px] text-[var(--text-secondary)]">
                  <Show when={remainingMarkers().length > 0}>
                    <div
                      class="flex items-center gap-2 rounded-lg px-2.5 py-1.5"
                      style={{
                        background: "var(--danger-soft)",
                        color: "var(--danger)",
                      }}
                    >
                      <span class="font-mono font-bold">{remainingMarkers().length}</span>
                      <span>
                        {t("resolveGuardMarkersLineHint").replace(
                          "{lines}",
                          markerLinesPreview()
                        )}
                      </span>
                    </div>
                  </Show>
                  <Show when={viewMode() === "three-way" && unresolvedConflicts().length > 0}>
                    <div
                      class="flex items-center gap-2 rounded-lg px-2.5 py-1.5"
                      style={{
                        background: "var(--danger-soft)",
                        color: "var(--danger)",
                      }}
                    >
                      <span class="font-mono font-bold">
                        {unresolvedConflicts().length}
                      </span>
                      <span>{t("resolveGuardConflicts")}</span>
                    </div>
                  </Show>
                  <Show
                    when={
                      viewMode() === "three-way" &&
                      unresolvedNonConflicting().length > 0
                    }
                  >
                    <div
                      class="flex items-center gap-2 rounded-lg px-2.5 py-1.5"
                      style={{
                        background: "var(--ours-bg)",
                        color: "var(--ours-solid)",
                      }}
                    >
                      <span class="font-mono font-bold">
                        {unresolvedNonConflicting().length}
                      </span>
                      <span>{t("resolveGuardChanges")}</span>
                    </div>
                  </Show>
                </div>
              </div>
            </div>

            <div class="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                class="glass-btn !py-1.5 !px-3 text-[12px]"
                onClick={() => {
                  setResolveGuardOpen(false);
                  jumpToFirstPending();
                }}
              >
                {t("backToResolve")}
              </button>
              <Show
                when={
                  viewMode() === "three-way" &&
                  unresolvedNonConflicting().length > 0
                }
              >
                <button
                  class="glass-btn glass-btn-primary !py-1.5 !px-3 text-[12px]"
                  onClick={() => {
                    applyAllNonConflicting();
                    setResolveGuardOpen(false);
                    if (unresolvedConflicts().length > 0 || remainingMarkers().length > 0) {
                      jumpToFirstPending();
                    }
                  }}
                >
                  <Wand2 size={12} />
                  <span>{t("applyNonConflictingNow")}</span>
                </button>
              </Show>
              <button
                class="glass-btn glass-btn-danger !py-1.5 !px-3 text-[12px]"
                onClick={() => void commitResolved(false)}
              >
                {t("resolveAnyway")}
              </button>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}

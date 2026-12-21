import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import type { Language } from "@codemirror/language";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronsUpDown,
  Columns2,
  Eye,
  FileSearch,
  FoldVertical,
  Highlighter,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Rows3,
  Undo2,
  UnfoldVertical,
  X,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { getCachedLanguage, loadLanguage } from "@/lib/langLoader";
import {
  highlightDiffWithContext,
  type ExpandedContextChunkLine,
  type ExpandedGapChunk,
} from "@/lib/syntaxHighlight";
import { buildSplitRows, computeHunksWordDiff } from "@/lib/wordDiff";
import type { DiffContextSource, LineRangeRequest, ParsedDiff } from "@/lib/types";
import {
  activeRepoPath,
  handleError,
  prefs,
  setBlameTarget,
  setFileHistoryTarget,
  t,
  updatePrefs,
} from "@/stores/appStore";
import { HighlightedLine } from "@/components/common/HighlightedLine";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

const DEFAULT_EXPAND_STEP = 20;
const MAX_FULL_EXPAND_LINES = 20_000;

interface GapSpec {
  index: number;
  kind: "head" | "middle" | "tail";
  newStart: number;
  newEnd: number;
  oldStart: number;
  oldEnd: number;
  oldOffset: number;
  count: number;
  top: number;
  bottom: number;
  remaining: number;
  topLines: ExpandedContextChunkLine[];
  bottomLines: ExpandedContextChunkLine[];
  fullyExpanded: boolean;
}

interface HunkDiffViewerProps {
  diff: ParsedDiff | null;
  contextSource?: DiffContextSource | null;
  interactive?: boolean;
  staged?: boolean;
  blameRev?: string | null;
  hideFileHistory?: boolean;
  maximized?: boolean;
  onToggleMaximize?: () => void;
  onCollapse?: () => void;
  collapseTitle?: string;
  onHunkAction?: (
    hunkIndex: number,
    lineIndices: number[],
    action: "stage" | "unstage" | "discard"
  ) => void;
}

function collectMissingRanges(
  requested: LineRangeRequest[],
  cache: Map<number, string>
): LineRangeRequest[] {
  const missing: LineRangeRequest[] = [];
  for (const r of requested) {
    if (r.endLine < r.startLine || r.endLine <= 0) continue;
    let segStart: number | null = null;
    for (let ln = Math.max(1, r.startLine); ln <= r.endLine; ln++) {
      if (!cache.has(ln)) {
        if (segStart === null) segStart = ln;
      } else if (segStart !== null) {
        missing.push({ startLine: segStart, endLine: ln - 1 });
        segStart = null;
      }
    }
    if (segStart !== null) {
      missing.push({ startLine: segStart, endLine: r.endLine });
    }
  }
  return missing;
}

function formatTemplate(template: string, n: number): string {
  return template.replace("{n}", String(n));
}

export function HunkDiffViewer(props: HunkDiffViewerProps) {
  const [selectedLines, setSelectedLines] = createSignal<Record<string, boolean>>({});
  const [syntaxLang, setSyntaxLang] = createSignal<Language | null>(null);
  const [expandedGaps, setExpandedGaps] = createSignal<
    Record<number, { top: number; bottom: number }>
  >({});
  const [lineCache, setLineCache] = createSignal<Map<number, string>>(new Map());
  const [totalFileLines, setTotalFileLines] = createSignal<number | null>(null);
  const [loadingGap, setLoadingGap] = createSignal<number | "all" | null>(null);
  const [customInputGap, setCustomInputGap] = createSignal<number | null>(null);
  const [customInputVal, setCustomInputVal] = createSignal("50");
  const [bodyEl, setBodyEl] = createSignal<HTMLDivElement | undefined>();

  let langLoadSeq = 0;
  let contextSeq = 0;
  let bodyRef: HTMLDivElement | undefined;
  let splitStartRatio = layout.diffSplitRatio;
  let splitWidth = 600;

  // Keep sticky horizontal headers clamped to the scroll viewport width while outer bars span full scrollWidth
  createEffect(() => {
    const el = bodyEl();
    if (!el) return;
    const syncViewportWidth = () => {
      el.style.setProperty("--diff-viewport-w", `${el.clientWidth}px`);
    };
    syncViewportWidth();
    const ro = new ResizeObserver(syncViewportWidth);
    ro.observe(el);
    onCleanup(() => ro.disconnect());
  });

  const contextSourceKey = createMemo(() => {
    const src = props.contextSource;
    if (!src) return "";
    switch (src.kind) {
      case "workingTree":
        return `wt:${src.filePath}`;
      case "stagedIndex":
        return `idx:${src.filePath}`;
      case "commit":
        return `commit:${src.oid}:${src.filePath}`;
      case "compare":
        return `cmp:${src.targetOid}:${src.filePath}`;
      case "stash":
        return `stash:${src.refName}:${src.isUntracked ? 1 : 0}:${src.filePath}`;
    }
  });

  const canExpandContext = createMemo(() => {
    const d = props.diff;
    const key = contextSourceKey();
    const rp = activeRepoPath();
    if (!d || !key || !rp || d.isBinary || d.truncated || d.hunks.length === 0) {
      return false;
    }
    const isPureDeletion =
      d.fileHeader.some((l) => l === "+++ /dev/null") ||
      d.hunks.every((h) => h.newStart === 0 && h.newCount === 0);
    if (isPureDeletion) return false;

    const isPureCreation = d.fileHeader.some((l) => l === "--- /dev/null");
    if (isPureCreation) return false;

    return true;
  });

  // Load syntax highlighting language
  createEffect(() => {
    const filePath = props.diff?.filePath;
    const seq = ++langLoadSeq;
    if (!filePath) {
      setSyntaxLang(null);
      return;
    }
    const cached = getCachedLanguage(filePath);
    if (cached !== undefined) {
      setSyntaxLang(cached);
      return;
    }
    setSyntaxLang(null);
    void loadLanguage(filePath).then((lang) => {
      if (seq === langLoadSeq) {
        setSyntaxLang(lang);
      }
    });
  });

  // Reset expansion state & probe total file line count whenever diff or contextSource changes
  createEffect(() => {
    const _d = props.diff;
    const key = contextSourceKey();
    const rp = activeRepoPath();
    const expandable = canExpandContext();
    const seq = ++contextSeq;

    setSelectedLines({});
    setExpandedGaps({});
    setLineCache(new Map());
    setTotalFileLines(null);
    setLoadingGap(null);
    setCustomInputGap(null);

    if (!expandable || !key || !rp || !props.contextSource) return;

    void ipc
      .getDiffContextLines(rp, props.contextSource, [])
      .then((resp) => {
        if (seq === contextSeq && resp.totalLines > 0) {
          setTotalFileLines(resp.totalLines);
        }
      })
      .catch(() => {
        // Non-fatal: head & middle gaps still work even if tail probe fails
      });
  });

  const gapSpecs = createMemo<GapSpec[]>(() => {
    const d = props.diff;
    if (!d || d.isBinary || d.hunks.length === 0 || !canExpandContext()) {
      return [];
    }
    const hunks = d.hunks;
    const state = expandedGaps();
    const cache = lineCache();
    const total = totalFileLines();
    const specs: GapSpec[] = [];

    const buildLines = (start: number, end: number, oldOffset: number): ExpandedContextChunkLine[] => {
      const out: ExpandedContextChunkLine[] = [];
      for (let ln = start; ln <= end; ln++) {
        out.push({
          oldNo: ln + oldOffset,
          newNo: ln,
          content: cache.get(ln) ?? "",
        });
      }
      return out;
    };

    for (let idx = 0; idx <= hunks.length; idx++) {
      let kind: "head" | "middle" | "tail";
      let newStart = 0;
      let newEnd = -1;
      let oldStart = 0;
      let oldEnd = -1;

      if (idx === 0) {
        kind = "head";
        const first = hunks[0];
        if (first.newStart > 1 && first.oldStart > 1) {
          newStart = 1;
          newEnd = first.newStart - 1;
          oldStart = 1;
          oldEnd = first.oldStart - 1;
        }
      } else if (idx === hunks.length) {
        kind = "tail";
        const last = hunks[hunks.length - 1];
        newStart = last.newStart + last.newCount;
        oldStart = last.oldStart + last.oldCount;
        if (total !== null && total >= newStart) {
          newEnd = total;
          oldEnd = oldStart + (newEnd - newStart);
        } else {
          newEnd = newStart - 1;
          oldEnd = oldStart - 1;
        }
      } else {
        kind = "middle";
        const prev = hunks[idx - 1];
        const next = hunks[idx];
        newStart = prev.newStart + prev.newCount;
        newEnd = next.newStart - 1;
        oldStart = prev.oldStart + prev.oldCount;
        oldEnd = next.oldStart - 1;
      }

      const count = newEnd >= newStart ? newEnd - newStart + 1 : 0;
      const oldOffset = oldStart - newStart;
      const cur = state[idx] ?? { top: 0, bottom: 0 };
      const top = kind === "head" ? 0 : Math.min(cur.top, count);
      const bottom = kind === "tail" ? 0 : Math.min(cur.bottom, Math.max(0, count - top));
      const remaining = Math.max(0, count - top - bottom);
      const topLines =
        top > 0 ? buildLines(newStart, newStart + top - 1, oldOffset) : [];
      const bottomLines =
        bottom > 0 ? buildLines(newEnd - bottom + 1, newEnd, oldOffset) : [];

      specs.push({
        index: idx,
        kind,
        newStart,
        newEnd,
        oldStart,
        oldEnd,
        oldOffset,
        count,
        top,
        bottom,
        remaining,
        topLines,
        bottomLines,
        fullyExpanded: count > 0 && remaining === 0,
      });
    }

    return specs;
  });

  const hasAnyHiddenLines = createMemo(() => gapSpecs().some((g) => g.remaining > 0));
  const hasAnyExpandedLines = createMemo(() =>
    gapSpecs().some((g) => g.top > 0 || g.bottom > 0)
  );
  const totalHiddenLines = createMemo(() =>
    gapSpecs().reduce((sum, g) => sum + g.remaining, 0)
  );

  const highlighted = createMemo(() => {
    const d = props.diff;
    if (!d || d.isBinary || d.hunks.length === 0) {
      return { hunkTokens: [], contextTokens: new Map() };
    }
    const chunks: ExpandedGapChunk[] = gapSpecs().map((g) => ({
      topLines: g.topLines,
      bottomLines: g.bottomLines,
      fullyExpanded: g.fullyExpanded,
    }));
    return highlightDiffWithContext(d.hunks, chunks, syntaxLang());
  });

  const wordDiffHunks = createMemo(() => {
    const d = props.diff;
    if (!d || d.isBinary || d.hunks.length === 0 || !(prefs().wordDiff ?? true)) {
      return [];
    }
    return computeHunksWordDiff(d.hunks);
  });

  const splitRowsByHunk = createMemo(() => {
    const d = props.diff;
    if (!d || d.isBinary || d.hunks.length === 0 || prefs().diffMode !== "split") {
      return [];
    }
    return d.hunks.map((hunk) => buildSplitRows(hunk));
  });

  const ensureRangesLoaded = async (
    ranges: LineRangeRequest[],
    seq: number
  ): Promise<boolean> => {
    const rp = activeRepoPath();
    const src = props.contextSource;
    if (!rp || !src) return false;
    const missing = collectMissingRanges(ranges, lineCache());
    if (missing.length === 0) return true;
    const resp = await ipc.getDiffContextLines(rp, src, missing);
    if (seq !== contextSeq) return false;
    if (resp.totalLines > 0) {
      setTotalFileLines(resp.totalLines);
    }
    const next = new Map(lineCache());
    for (const item of resp.lines) {
      next.set(item.lineNo, item.content);
    }
    setLineCache(next);
    return true;
  };

  const findVisibleHunkEl = (): Element | null => {
    if (!bodyRef) return null;
    const bodyTop = bodyRef.getBoundingClientRect().top;
    const blocks = bodyRef.querySelectorAll("[data-hunk-block]");
    for (const el of blocks) {
      if (el.getBoundingClientRect().bottom > bodyTop + 8) {
        return el;
      }
    }
    return blocks[0] ?? null;
  };

  const preserveScrollAnchor = (anchor: Element | null, mutate: () => void) => {
    if (!bodyRef || !anchor) {
      mutate();
      return;
    }
    const beforeTop = anchor.getBoundingClientRect().top;
    mutate();
    const afterTop = anchor.getBoundingClientRect().top;
    const delta = afterTop - beforeTop;
    if (delta !== 0) {
      bodyRef.scrollTop += delta;
    }
  };

  const expandGap = async (
    gapIdx: number,
    direction: "down" | "up" | "all",
    count?: number
  ) => {
    const spec = gapSpecs()[gapIdx];
    if (!spec || spec.remaining <= 0) return;

    const seq = contextSeq;
    let startLine: number;
    let endLine: number;
    let nextTop = spec.top;
    let nextBottom = spec.bottom;

    if (direction === "all") {
      startLine = spec.newStart + spec.top;
      endLine = spec.newEnd - spec.bottom;
      if (spec.kind === "head") {
        nextBottom = spec.count - spec.top;
      } else {
        nextTop = spec.count - spec.bottom;
      }
    } else if (direction === "down") {
      if (spec.kind === "head") return;
      const step = Math.min(Math.max(1, count ?? DEFAULT_EXPAND_STEP), spec.remaining);
      startLine = spec.newStart + spec.top;
      endLine = startLine + step - 1;
      nextTop = spec.top + step;
    } else {
      if (spec.kind === "tail") return;
      const step = Math.min(Math.max(1, count ?? DEFAULT_EXPAND_STEP), spec.remaining);
      endLine = spec.newEnd - spec.bottom;
      startLine = endLine - step + 1;
      nextBottom = spec.bottom + step;
    }

    setLoadingGap(gapIdx);
    try {
      const ok = await ensureRangesLoaded([{ startLine, endLine }], seq);
      if (!ok) return;

      const shouldAnchorBelow =
        direction === "up" || (direction === "all" && spec.kind === "head");
      const anchor = shouldAnchorBelow
        ? bodyRef?.querySelector(`[data-hunk-block="${gapIdx}"]`) ?? null
        : null;

      preserveScrollAnchor(anchor, () => {
        setExpandedGaps((prev) => ({
          ...prev,
          [gapIdx]: { top: nextTop, bottom: nextBottom },
        }));
      });
      if (customInputGap() === gapIdx && spec.count - nextTop - nextBottom <= 0) {
        setCustomInputGap(null);
      }
    } catch (err) {
      handleError(err);
    } finally {
      if (seq === contextSeq) {
        setLoadingGap(null);
      }
    }
  };

  const expandAllGaps = async () => {
    const specs = gapSpecs();
    const pending = specs.filter((g) => g.remaining > 0);
    if (pending.length === 0) return;

    const seq = contextSeq;
    const ranges: LineRangeRequest[] = [];
    const targetState: Record<number, { top: number; bottom: number }> = { ...expandedGaps() };
    let budget = MAX_FULL_EXPAND_LINES;

    for (const g of pending) {
      if (budget <= 0) break;
      const take = Math.min(g.remaining, budget);
      budget -= take;
      if (g.kind === "head") {
        const endLine = g.newEnd - g.bottom;
        const startLine = endLine - take + 1;
        ranges.push({ startLine, endLine });
        targetState[g.index] = { top: 0, bottom: g.bottom + take };
      } else {
        const startLine = g.newStart + g.top;
        const endLine = startLine + take - 1;
        ranges.push({ startLine, endLine });
        targetState[g.index] = { top: g.top + take, bottom: g.bottom };
      }
    }

    if (ranges.length === 0) return;
    setLoadingGap("all");
    try {
      const ok = await ensureRangesLoaded(ranges, seq);
      if (!ok) return;
      const anchor = findVisibleHunkEl();
      preserveScrollAnchor(anchor, () => {
        setExpandedGaps(targetState);
        setCustomInputGap(null);
      });
    } catch (err) {
      handleError(err);
    } finally {
      if (seq === contextSeq) {
        setLoadingGap(null);
      }
    }
  };

  const collapseAllGaps = () => {
    const anchor = findVisibleHunkEl();
    preserveScrollAnchor(anchor, () => {
      setExpandedGaps({});
      setCustomInputGap(null);
    });
  };

  const clampSplitRatio = (next: number) =>
    clampNumber(next, LAYOUT_LIMITS.diffSplitRatio.min, LAYOUT_LIMITS.diffSplitRatio.max);

  const toggleLine = (hunkIdx: number, lineIdx: number) => {
    const key = `${hunkIdx}:${lineIdx}`;
    setSelectedLines((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectedForHunk = (hunkIdx: number): number[] => {
    const out: number[] = [];
    for (const [k, v] of Object.entries(selectedLines())) {
      if (!v) continue;
      const [h, l] = k.split(":").map(Number);
      if (h === hunkIdx) out.push(l);
    }
    return out;
  };

  const clearHunkSelection = (hunkIdx: number) => {
    setSelectedLines((prev) => {
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.startsWith(`${hunkIdx}:`)) next[k] = v;
      }
      return next;
    });
  };

  const SplitDivider = () => (
    <ResizeHandle
      orientation="vertical"
      variant="inline"
      class="!absolute top-0 bottom-0 -translate-x-1/2"
      style={{ left: `${(layout.diffSplitRatio * 100).toFixed(2)}%` }}
      title={t("resizeWidthHint")}
      onDragStart={() => {
        splitStartRatio = layout.diffSplitRatio;
        splitWidth = Math.max(200, bodyRef?.clientWidth ?? 600);
      }}
      onDrag={(dx) => {
        updateLayout("diffSplitRatio", clampSplitRatio(splitStartRatio + dx / splitWidth));
      }}
      onDragEnd={persistLayout}
      onStep={(step) => {
        const w = Math.max(200, bodyRef?.clientWidth ?? 600);
        updateLayout(
          "diffSplitRatio",
          clampSplitRatio(layout.diffSplitRatio + step / w),
          true
        );
      }}
      onReset={() => resetLayoutKey("diffSplitRatio")}
    />
  );

  const ExpandedContextRows = (p: { lines: ExpandedContextChunkLine[] }) => (
    <Show when={p.lines.length > 0}>
      <Show when={prefs().diffMode === "unified"}>
        <table class="w-full border-collapse">
          <tbody>
            <For each={p.lines}>
              {(line) => (
                <tr>
                  <td class="w-11 min-w-[2.75rem] shrink-0 px-2 text-right opacity-45 select-none">
                    {line.oldNo}
                  </td>
                  <td class="w-11 min-w-[2.75rem] shrink-0 px-2 text-right opacity-45 select-none">
                    {line.newNo}
                  </td>
                  <td class="w-5 min-w-[1.25rem] text-center select-none font-bold text-transparent">
                    {" "}
                  </td>
                  <td
                    class="whitespace-pre pr-4"
                    style={{ color: "var(--text-primary)" }}
                  >
                    <HighlightedLine
                      tokens={highlighted().contextTokens.get(line.newNo)}
                      fallback={line.content}
                    />
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
      <Show when={prefs().diffMode === "split"}>
        <div
          class="relative grid divide-x"
          style={{
            "border-color": "var(--divider)",
            "grid-template-columns": `${(layout.diffSplitRatio * 100).toFixed(2)}% ${(
              (1 - layout.diffSplitRatio) *
              100
            ).toFixed(2)}%`,
          }}
        >
          <SplitDivider />
          <For each={p.lines}>
            {(line) => (
              <>
                <div
                  class="flex gap-2 px-2 whitespace-pre overflow-x-auto"
                  style={{ color: "var(--text-primary)" }}
                >
                  <span class="w-9 min-w-[2.25rem] shrink-0 text-right opacity-45 select-none">
                    {line.oldNo}
                  </span>
                  <span>
                    <HighlightedLine
                      tokens={highlighted().contextTokens.get(line.newNo)}
                      fallback={line.content}
                    />
                  </span>
                </div>
                <div
                  class="flex gap-2 px-2 whitespace-pre overflow-x-auto"
                  style={{ color: "var(--text-primary)" }}
                >
                  <span class="w-9 min-w-[2.25rem] shrink-0 text-right opacity-45 select-none">
                    {line.newNo}
                  </span>
                  <span>
                    <HighlightedLine
                      tokens={highlighted().contextTokens.get(line.newNo)}
                      fallback={line.content}
                    />
                  </span>
                </div>
              </>
            )}
          </For>
        </div>
      </Show>
    </Show>
  );

  const GapExpanderBar = (p: { gapIndex: number }) => {
    const spec = () => gapSpecs()[p.gapIndex];
    const isLoading = () => loadingGap() === p.gapIndex || loadingGap() === "all";
    const isCustomOpen = () => customInputGap() === p.gapIndex;

    const submitCustom = (dir: "up" | "down") => {
      const n = parseInt(customInputVal().trim(), 10);
      if (!Number.isFinite(n) || n <= 0) return;
      void expandGap(p.gapIndex, dir, n);
    };

    return (
      <Show when={spec() && spec()!.remaining > 0}>
        {(() => {
          const g = () => spec()!;
          return (
            <div
              class="border-y font-sans text-[11px] select-none"
              style={{
                background: "var(--diff-hunk-bg)",
                color: "var(--diff-hunk-text)",
                "border-color": "var(--divider)",
              }}
            >
              <div
                class="sticky left-0 flex flex-wrap items-center gap-1.5 px-3 py-1"
                style={
                  prefs().diffMode === "unified"
                    ? { width: "var(--diff-viewport-w, 100%)" }
                    : undefined
                }
              >
                <Show
                  when={!isLoading()}
                  fallback={
                    <span class="inline-flex items-center gap-1 opacity-80">
                      <Loader2 size={11} class="animate-spin" />
                      <span>{t("loadingContext")}</span>
                    </span>
                  }
                >
                  {/* Head gap: expand upward */}
                  <Show when={g().kind === "head"}>
                    <Show when={g().remaining > DEFAULT_EXPAND_STEP}>
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => void expandGap(p.gapIndex, "up", DEFAULT_EXPAND_STEP)}
                        title={formatTemplate(t("expandUp"), DEFAULT_EXPAND_STEP)}
                      >
                        <ArrowUp size={10} />
                        <span>+{DEFAULT_EXPAND_STEP}</span>
                      </button>
                    </Show>
                    <button
                      class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                      onClick={() => void expandGap(p.gapIndex, "all")}
                      title={formatTemplate(t("expandToTop"), g().remaining)}
                    >
                      <ChevronsUpDown size={10} />
                      <span>{formatTemplate(t("expandToTop"), g().remaining)}</span>
                    </button>
                  </Show>

                  {/* Middle gap: expand down, expand all, expand up */}
                  <Show when={g().kind === "middle"}>
                    <Show when={g().remaining > DEFAULT_EXPAND_STEP}>
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => void expandGap(p.gapIndex, "down", DEFAULT_EXPAND_STEP)}
                        title={formatTemplate(t("expandDown"), DEFAULT_EXPAND_STEP)}
                      >
                        <ArrowDown size={10} />
                        <span>+{DEFAULT_EXPAND_STEP}</span>
                      </button>
                    </Show>
                    <button
                      class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                      onClick={() => void expandGap(p.gapIndex, "all")}
                      title={formatTemplate(t("expandAllGap"), g().remaining)}
                    >
                      <ChevronsUpDown size={10} />
                      <span>{formatTemplate(t("expandAllGap"), g().remaining)}</span>
                    </button>
                    <Show when={g().remaining > DEFAULT_EXPAND_STEP}>
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => void expandGap(p.gapIndex, "up", DEFAULT_EXPAND_STEP)}
                        title={formatTemplate(t("expandUp"), DEFAULT_EXPAND_STEP)}
                      >
                        <ArrowUp size={10} />
                        <span>+{DEFAULT_EXPAND_STEP}</span>
                      </button>
                    </Show>
                  </Show>

                  {/* Tail gap: expand downward */}
                  <Show when={g().kind === "tail"}>
                    <Show when={g().remaining > DEFAULT_EXPAND_STEP}>
                      <button
                        class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                        onClick={() => void expandGap(p.gapIndex, "down", DEFAULT_EXPAND_STEP)}
                        title={formatTemplate(t("expandDown"), DEFAULT_EXPAND_STEP)}
                      >
                        <ArrowDown size={10} />
                        <span>+{DEFAULT_EXPAND_STEP}</span>
                      </button>
                    </Show>
                    <button
                      class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                      onClick={() => void expandGap(p.gapIndex, "all")}
                      title={formatTemplate(t("expandToBottom"), g().remaining)}
                    >
                      <ChevronsUpDown size={10} />
                      <span>{formatTemplate(t("expandToBottom"), g().remaining)}</span>
                    </button>
                  </Show>

                  {/* Custom line count inline editor */}
                  <Show when={g().remaining > DEFAULT_EXPAND_STEP}>
                    <Show
                      when={isCustomOpen()}
                      fallback={
                        <button
                          class="glass-btn !py-0.5 !px-2 text-[10.5px] opacity-85 hover:opacity-100"
                          onClick={() => {
                            setCustomInputVal(
                              String(Math.min(50, g().remaining))
                            );
                            setCustomInputGap(p.gapIndex);
                          }}
                          title={t("customExpandLines")}
                        >
                          <span>{t("customExpandLines")}…</span>
                        </button>
                      }
                    >
                      <div class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5" style={{ background: "var(--glass-content-bg)", "border-color": "var(--divider)" }}>
                        <input
                          type="number"
                          min={1}
                          max={g().remaining}
                          value={customInputVal()}
                          onInput={(e) => setCustomInputVal(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              submitCustom(g().kind === "head" ? "up" : "down");
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setCustomInputGap(null);
                            }
                          }}
                          placeholder={t("customExpandPlaceholder")}
                          class="w-14 bg-transparent text-center font-mono text-[10.5px] text-[var(--text-primary)] outline-none"
                          ref={(el) => {
                            requestAnimationFrame(() => {
                              el.focus();
                              el.select();
                            });
                          }}
                        />
                        <Show when={g().kind !== "head"}>
                          <button
                            class="glass-btn !py-0 !px-1.5 text-[10px]"
                            onClick={() => submitCustom("down")}
                            title={t("expandDownShort")}
                          >
                            <ArrowDown size={9} />
                            <span>{t("expandDownShort")}</span>
                          </button>
                        </Show>
                        <Show when={g().kind !== "tail"}>
                          <button
                            class="glass-btn !py-0 !px-1.5 text-[10px]"
                            onClick={() => submitCustom("up")}
                            title={t("expandUpShort")}
                          >
                            <ArrowUp size={9} />
                            <span>{t("expandUpShort")}</span>
                          </button>
                        </Show>
                        <button
                          class="rounded p-0.5 opacity-60 hover:opacity-100"
                          onClick={() => setCustomInputGap(null)}
                          title={t("cancel")}
                        >
                          <X size={10} />
                        </button>
                      </div>
                    </Show>
                  </Show>
                </Show>

                <span class="ml-1 opacity-70">
                  {formatTemplate(t("hiddenLinesCount"), g().remaining)}
                </span>
              </div>
            </div>
          );
        })()}
      </Show>
    );
  };

  return (
    <div
      class="glass-content flex h-full flex-col overflow-hidden rounded-xl"
      style={props.maximized ? { "box-shadow": "var(--glass-shadow-float)" } : undefined}
    >
      <Show
        when={props.diff}
        fallback={
          <div class="flex flex-1 items-center justify-center text-[12.5px] text-[var(--text-muted)]">
            Select a file to inspect diff
          </div>
        }
      >
        {(d) => (
          <>
            {/* Diff header toolbar */}
            <div
              class="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3 text-[12px]"
              style={{ "border-color": "var(--divider)" }}
            >
              <div class="flex min-w-0 items-center gap-2">
                <span class="font-mono font-medium truncate" title={d().filePath}>
                  {d().filePath}
                </span>
                <span class="font-mono text-[11px]" style={{ color: "var(--success)" }}>
                  +{d().additions}
                </span>
                <span class="font-mono text-[11px]" style={{ color: "var(--danger)" }}>
                  -{d().deletions}
                </span>
                <Show when={d().truncated}>
                  <span
                    class="rounded px-1.5 py-0.5 text-[10px]"
                    style={{ background: "var(--warning-soft)", color: "var(--warning)" }}
                  >
                    Truncated (large file)
                  </span>
                </Show>
              </div>

              <div class="flex shrink-0 items-center gap-1">
                <Show when={canExpandContext() && (hasAnyHiddenLines() || hasAnyExpandedLines())}>
                  <Show when={hasAnyHiddenLines()}>
                    <button
                      class="glass-btn !py-0.5 !px-2 text-[11px]"
                      disabled={loadingGap() !== null}
                      onClick={() => void expandAllGaps()}
                      title={`${t("expandAllContext")} (${formatTemplate(
                        t("hiddenLinesCount"),
                        totalHiddenLines()
                      )})`}
                    >
                      <Show
                        when={loadingGap() !== "all"}
                        fallback={<Loader2 size={11} class="animate-spin" />}
                      >
                        <UnfoldVertical size={11} />
                      </Show>
                      <span>{t("expandAllContextShort")}</span>
                    </button>
                  </Show>
                  <Show when={hasAnyExpandedLines()}>
                    <button
                      class="glass-btn !py-0.5 !px-2 text-[11px] !border-[var(--accent)]"
                      disabled={loadingGap() !== null}
                      onClick={collapseAllGaps}
                      title={t("collapseContext")}
                    >
                      <FoldVertical size={11} />
                      <span>{t("collapseContextShort")}</span>
                    </button>
                  </Show>
                </Show>
                <button
                  class={`glass-btn !py-0.5 !px-2 text-[11px] ${(prefs().wordDiff ?? true) ? "!border-[var(--accent)]" : ""}`}
                  onClick={() => void updatePrefs({ wordDiff: !(prefs().wordDiff ?? true) })}
                  title={t("wordDiff")}
                >
                  <Highlighter size={11} />
                  <span>{t("wordDiffShort")}</span>
                </button>
                <button
                  class={`glass-btn !py-0.5 !px-2 text-[11px] ${prefs().ignoreWhitespace ? "!border-[var(--accent)]" : ""}`}
                  onClick={() => void updatePrefs({ ignoreWhitespace: !prefs().ignoreWhitespace })}
                  title={t("ignoreWhitespace")}
                >
                  <Eye size={11} />
                  <span>WS</span>
                </button>
                <button
                  class="glass-btn !py-0.5 !px-2 text-[11px]"
                  onClick={() =>
                    void updatePrefs({
                      diffMode: prefs().diffMode === "unified" ? "split" : "unified",
                    })
                  }
                  title={t("diffMode")}
                >
                  {prefs().diffMode === "unified" ? <Columns2 size={11} /> : <Rows3 size={11} />}
                </button>
                <Show when={!props.hideFileHistory}>
                  <button
                    class="glass-btn !py-0.5 !px-2 text-[11px]"
                    onClick={() =>
                      setFileHistoryTarget({
                        filePath: d().filePath,
                        initialOid: props.blameRev ?? null,
                      })
                    }
                    title={t("fileHistory")}
                  >
                    <History size={11} />
                    <span>{t("fileHistory")}</span>
                  </button>
                </Show>
                <button
                  class="glass-btn !py-0.5 !px-2 text-[11px]"
                  onClick={() =>
                    setBlameTarget({ filePath: d().filePath, rev: props.blameRev ?? null })
                  }
                  title={t("blame")}
                >
                  <FileSearch size={11} />
                  <span>{t("blame")}</span>
                </button>
                <Show when={props.onToggleMaximize}>
                  <button
                    class={`glass-btn !py-0.5 !px-1.5 text-[11px] ${
                      props.maximized ? "!border-[var(--accent)]" : ""
                    }`}
                    onClick={() => props.onToggleMaximize?.()}
                    title={props.maximized ? t("restoreDiffView") : t("maximizeDiffView")}
                  >
                    {props.maximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  </button>
                </Show>
                <Show when={props.onCollapse}>
                  <button
                    class="glass-btn !py-0.5 !px-1.5 text-[11px]"
                    onClick={() => props.onCollapse?.()}
                    title={props.collapseTitle ?? t("hideCommitDetail")}
                  >
                    <ChevronDown size={12} />
                  </button>
                </Show>
              </div>
            </div>

            {/* Body: single unified scrollable container for seamless context scrolling */}
            <div
              ref={(el) => {
                bodyRef = el;
                setBodyEl(el);
              }}
              class="flex-1 overflow-auto font-mono select-text"
              style={{ "font-size": `${prefs().fontSize}px` }}
            >
              <div
                class={prefs().diffMode === "unified" ? "min-w-full w-fit" : "w-full"}
              >
              <Show when={d().isBinary}>
                <div class="p-6 text-center text-[var(--text-muted)]">
                  Binary file changed (preview unavailable for non-text binary).
                </div>
              </Show>

              <Show when={!d().isBinary && d().hunks.length === 0}>
                <div class="p-6 text-center text-[var(--text-muted)]">
                  No textual diff hunks (mode/whitespace/empty change).
                </div>
              </Show>

              {/* Head gap before hunk 0 */}
              <Show when={gapSpecs()[0]}>
                {(headGap) => (
                  <>
                    <GapExpanderBar gapIndex={0} />
                    <ExpandedContextRows lines={headGap().bottomLines} />
                  </>
                )}
              </Show>

              <For each={d().hunks}>
                {(hunk, hIdx) => {
                  const selCount = () => selectedForHunk(hIdx()).length;
                  const gapAbove = () => gapSpecs()[hIdx()];
                  const gapBelow = () => gapSpecs()[hIdx() + 1];
                  const joinedAbove = () => !!gapAbove()?.fullyExpanded;
                  const joinedBelow = () =>
                    !!gapBelow()?.fullyExpanded ||
                    (gapBelow()?.topLines.length ?? 0) > 0;
                  const showHunkHeader = () =>
                    Boolean(props.interactive && props.onHunkAction) || !joinedAbove();

                  return (
                    <>
                      <div
                        data-hunk-block={hIdx()}
                        class={joinedBelow() ? "" : "mb-1"}
                      >
                        {/* Hunk header */}
                        <Show when={showHunkHeader()}>
                          <div
                            class="sticky top-0 z-10 border-y text-[11px]"
                            style={{
                              background: "var(--glass-content-bg)",
                              color: "var(--diff-hunk-text)",
                              "border-color": "var(--divider)",
                            }}
                          >
                            <div
                              class="sticky left-0 flex items-center justify-between gap-2 px-3 py-1"
                              style={
                                prefs().diffMode === "unified"
                                  ? { width: "var(--diff-viewport-w, 100%)" }
                                  : undefined
                              }
                            >
                            <span class="truncate font-mono">{hunk.header}</span>
                            <Show when={props.interactive && props.onHunkAction}>
                              <div class="flex shrink-0 items-center gap-1">
                                <Show when={!props.staged}>
                                  <button
                                    class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                                    onClick={() => {
                                      props.onHunkAction?.(
                                        hIdx(),
                                        selectedForHunk(hIdx()),
                                        "stage"
                                      );
                                      clearHunkSelection(hIdx());
                                    }}
                                  >
                                    <Plus size={10} />
                                    <span>
                                      {selCount() > 0
                                        ? `${t("stageSelected")} (${selCount()})`
                                        : t("stageHunk")}
                                    </span>
                                  </button>
                                  <button
                                    class="glass-btn glass-btn-danger !py-0.5 !px-1.5 text-[10.5px]"
                                    onClick={() => {
                                      props.onHunkAction?.(
                                        hIdx(),
                                        selectedForHunk(hIdx()),
                                        "discard"
                                      );
                                      clearHunkSelection(hIdx());
                                    }}
                                    title={t("discardHunk")}
                                  >
                                    <Undo2 size={10} />
                                  </button>
                                </Show>
                                <Show when={props.staged}>
                                  <button
                                    class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                                    onClick={() => {
                                      props.onHunkAction?.(
                                        hIdx(),
                                        selectedForHunk(hIdx()),
                                        "unstage"
                                      );
                                      clearHunkSelection(hIdx());
                                    }}
                                  >
                                    <Minus size={10} />
                                    <span>
                                      {selCount() > 0
                                        ? `${t("unstageSelected")} (${selCount()})`
                                        : t("unstageHunk")}
                                    </span>
                                  </button>
                                </Show>
                              </div>
                            </Show>
                            </div>
                          </div>
                        </Show>

                        {/* Unified mode */}
                        <Show when={prefs().diffMode === "unified"}>
                          <table class="w-full border-collapse">
                            <tbody>
                              <For each={hunk.lines}>
                                {(line, lIdx) => {
                                  const isChange = line.kind === "add" || line.kind === "del";
                                  const isSel = () => !!selectedLines()[`${hIdx()}:${lIdx()}`];
                                  return (
                                    <tr
                                      style={{
                                        background:
                                          line.kind === "add"
                                            ? "var(--diff-add-bg)"
                                            : line.kind === "del"
                                            ? "var(--diff-del-bg)"
                                            : undefined,
                                        outline: isSel() ? "1px solid var(--accent)" : undefined,
                                      }}
                                    >
                                      <td
                                        class="w-11 min-w-[2.75rem] shrink-0 px-2 text-right opacity-55 select-none cursor-pointer"
                                        style={{
                                          background:
                                            line.kind === "add"
                                              ? "var(--diff-add-gutter)"
                                              : line.kind === "del"
                                              ? "var(--diff-del-gutter)"
                                              : undefined,
                                        }}
                                        onClick={() =>
                                          props.interactive && isChange && toggleLine(hIdx(), lIdx())
                                        }
                                      >
                                        {line.oldNo ?? ""}
                                      </td>
                                      <td
                                        class="w-11 min-w-[2.75rem] shrink-0 px-2 text-right opacity-55 select-none cursor-pointer"
                                        style={{
                                          background:
                                            line.kind === "add"
                                              ? "var(--diff-add-gutter)"
                                              : line.kind === "del"
                                              ? "var(--diff-del-gutter)"
                                              : undefined,
                                        }}
                                        onClick={() =>
                                          props.interactive && isChange && toggleLine(hIdx(), lIdx())
                                        }
                                      >
                                        {line.newNo ?? ""}
                                      </td>
                                      <td
                                        class="w-5 min-w-[1.25rem] text-center select-none font-bold"
                                        style={{
                                          color:
                                            line.kind === "add"
                                              ? "var(--success)"
                                              : line.kind === "del"
                                              ? "var(--danger)"
                                              : "transparent",
                                        }}
                                      >
                                        {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                                      </td>
                                      <td
                                        class={`whitespace-pre pr-4 ${line.kind === "meta" ? "italic" : ""}`}
                                        style={{
                                          color:
                                            line.kind === "meta"
                                              ? "var(--text-muted)"
                                              : syntaxLang()
                                              ? "var(--text-primary)"
                                              : line.kind === "add"
                                              ? "var(--diff-add-text)"
                                              : line.kind === "del"
                                              ? "var(--diff-del-text)"
                                              : "var(--text-primary)",
                                        }}
                                      >
                                        <HighlightedLine
                                          tokens={highlighted().hunkTokens[hIdx()]?.[lIdx()]}
                                          fallback={line.content}
                                          inlineDiff={wordDiffHunks()[hIdx()]?.[lIdx()]}
                                        />
                                      </td>
                                    </tr>
                                  );
                                }}
                              </For>
                            </tbody>
                          </table>
                        </Show>

                        {/* Split mode */}
                        <Show when={prefs().diffMode === "split"}>
                          <div
                            class="relative grid divide-x"
                            style={{
                              "border-color": "var(--divider)",
                              "grid-template-columns": `${(layout.diffSplitRatio * 100).toFixed(2)}% ${(
                                (1 - layout.diffSplitRatio) *
                                100
                              ).toFixed(2)}%`,
                            }}
                          >
                            <SplitDivider />
                            <For each={splitRowsByHunk()[hIdx()] ?? []}>
                              {(row) => {
                                const left = row.left;
                                const right = row.right;
                                return (
                                  <>
                                    <div
                                      class={`flex gap-2 px-2 whitespace-pre overflow-x-auto ${
                                        left?.line.kind === "meta" ? "italic" : ""
                                      }`}
                                      style={{
                                        background:
                                          left?.line.kind === "del"
                                            ? "var(--diff-del-bg)"
                                            : undefined,
                                        color: !left
                                          ? "var(--text-muted)"
                                          : left.line.kind === "meta"
                                          ? "var(--text-muted)"
                                          : syntaxLang()
                                          ? "var(--text-primary)"
                                          : left.line.kind === "del"
                                          ? "var(--diff-del-text)"
                                          : "var(--text-primary)",
                                        opacity: !left ? 0.25 : 1,
                                      }}
                                    >
                                      <span class="w-9 min-w-[2.25rem] shrink-0 text-right opacity-50 select-none">
                                        {left?.line.oldNo ?? ""}
                                      </span>
                                      <span>
                                        <Show when={left}>
                                          {(item) => (
                                            <HighlightedLine
                                              tokens={highlighted().hunkTokens[hIdx()]?.[item().lineIdx]}
                                              fallback={item().line.content}
                                              inlineDiff={wordDiffHunks()[hIdx()]?.[item().lineIdx]}
                                            />
                                          )}
                                        </Show>
                                      </span>
                                    </div>
                                    <div
                                      class={`flex gap-2 px-2 whitespace-pre overflow-x-auto ${
                                        right?.line.kind === "meta" ? "italic" : ""
                                      }`}
                                      style={{
                                        background:
                                          right?.line.kind === "add"
                                            ? "var(--diff-add-bg)"
                                            : undefined,
                                        color: !right
                                          ? "var(--text-muted)"
                                          : right.line.kind === "meta"
                                          ? "var(--text-muted)"
                                          : syntaxLang()
                                          ? "var(--text-primary)"
                                          : right.line.kind === "add"
                                          ? "var(--diff-add-text)"
                                          : "var(--text-primary)",
                                        opacity: !right ? 0.25 : 1,
                                      }}
                                    >
                                      <span class="w-9 min-w-[2.25rem] shrink-0 text-right opacity-50 select-none">
                                        {right?.line.newNo ?? ""}
                                      </span>
                                      <span>
                                        <Show when={right}>
                                          {(item) => (
                                            <HighlightedLine
                                              tokens={highlighted().hunkTokens[hIdx()]?.[item().lineIdx]}
                                              fallback={item().line.content}
                                              inlineDiff={wordDiffHunks()[hIdx()]?.[item().lineIdx]}
                                            />
                                          )}
                                        </Show>
                                      </span>
                                    </div>
                                  </>
                                );
                              }}
                            </For>
                          </div>
                        </Show>
                      </div>

                      {/* Gap after hunk hIdx (middle gap or tail gap) */}
                      <Show when={gapBelow()}>
                        {(gap) => (
                          <>
                            <ExpandedContextRows lines={gap().topLines} />
                            <GapExpanderBar gapIndex={hIdx() + 1} />
                            <ExpandedContextRows lines={gap().bottomLines} />
                          </>
                        )}
                      </Show>
                    </>
                  );
                }}
              </For>
              </div>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}

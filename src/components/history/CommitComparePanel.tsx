import { createMemo, createSignal, For, Show } from "solid-js";
import { ArrowDown, ArrowLeftRight, Copy, GitCompareArrows, Loader2, Search, X } from "lucide-solid";
import { formatRelativeTime } from "@/lib/langLoader";
import type { CommitComparison, CompareFileChange, CompareMode, ParsedDiff } from "@/lib/types";
import { notify, prefs, t } from "@/stores/appStore";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

export interface CommitComparePanelProps {
  comparison: CommitComparison | null;
  loading: boolean;
  selectedFile: CompareFileChange | null;
  fileDiff: ParsedDiff | null;
  onSelectFile: (file: CompareFileChange) => void;
  onSwap: () => void;
  onModeChange: (mode: CompareMode) => void;
  onClose: () => void;
}

export function CommitComparePanel(props: CommitComparePanelProps) {
  let detailRowRef: HTMLDivElement | undefined;
  let metaCardRef: HTMLDivElement | undefined;
  let summaryRef: HTMLDivElement | undefined;
  let startMetaWidth = layout.historyMetaWidth;
  let startCommitInfoHeight = 148;

  const [fileFilter, setFileFilter] = createSignal("");

  const clampMetaWidth = (next: number) => {
    const totalW = detailRowRef?.clientWidth ?? window.innerWidth;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.historyMetaWidth.max,
      Math.max(LAYOUT_LIMITS.historyMetaWidth.min, totalW - 320)
    );
    return Math.round(clampNumber(next, LAYOUT_LIMITS.historyMetaWidth.min, dynamicMax));
  };

  const clampSummaryHeight = (next: number) => {
    const cardH = metaCardRef?.clientHeight ?? 320;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.historyCommitInfoHeight.max,
      Math.max(LAYOUT_LIMITS.historyCommitInfoHeight.min, cardH - 88)
    );
    return Math.round(
      clampNumber(next, LAYOUT_LIMITS.historyCommitInfoHeight.min, dynamicMax)
    );
  };

  const filteredFiles = createMemo(() => {
    const files = props.comparison?.files ?? [];
    const q = fileFilter().trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      (f) =>
        f.path.toLowerCase().includes(q) ||
        (f.origPath && f.origPath.toLowerCase().includes(q))
    );
  });

  const statusColor = (status: string) => {
    switch (status) {
      case "A":
        return "var(--success)";
      case "D":
        return "var(--danger)";
      case "R":
      case "C":
        return "var(--purple)";
      default:
        return "var(--accent)";
    }
  };

  const blameRev = () => {
    const comp = props.comparison;
    const f = props.selectedFile;
    if (!comp) return null;
    if (f?.status === "D") return comp.base.oid;
    return comp.target.oid;
  };

  const isSelected = (f: CompareFileChange) => {
    const sel = props.selectedFile;
    return !!sel && sel.path === f.path && sel.origPath === f.origPath;
  };

  return (
    <div
      ref={detailRowRef}
      class="flex shrink-0 overflow-hidden"
      style={{
        height: `${(layout.historyDetailRatio * 100).toFixed(2)}%`,
        "min-height": "160px",
        "max-height": "calc(100% - 148px)",
      }}
    >
      {/* Left: Comparison Summary & Changed Files */}
      <div
        ref={metaCardRef}
        class="glass-content flex shrink-0 flex-col overflow-hidden rounded-xl p-2.5"
        style={{
          width: `${layout.historyMetaWidth}px`,
          "max-width": "60%",
        }}
      >
        <Show
          when={props.comparison}
          fallback={
            <div class="flex flex-1 flex-col items-center justify-center gap-2 text-[12px] text-[var(--text-muted)]">
              <Loader2 size={18} class="animate-spin opacity-70" />
              <span>{t("compareLoading")}</span>
            </div>
          }
        >
          {(comp) => (
            <>
              <div
                ref={summaryRef}
                class="shrink-0 overflow-y-auto pb-1.5"
                style={
                  layout.historyCommitInfoHeight !== null
                    ? {
                        height: `${layout.historyCommitInfoHeight}px`,
                        "max-height": "calc(100% - 76px)",
                      }
                    : { "max-height": "52%" }
                }
              >
                {/* Header & quick controls */}
                <div class="flex items-center justify-between gap-1.5 pb-1.5">
                  <div class="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold">
                    <GitCompareArrows size={13} style={{ color: "var(--accent)" }} />
                    <span class="truncate">{t("compareCommits")}</span>
                    <button
                      type="button"
                      class="rounded px-1.5 py-[1px] font-mono text-[10px] cursor-pointer"
                      style={{
                        background: "var(--glass-pill-bg)",
                        color: "var(--text-secondary)",
                      }}
                      title={
                        comp().mode === "two-dot"
                          ? t("compareTwoDotHint")
                          : t("compareThreeDotHint")
                      }
                      onClick={() =>
                        props.onModeChange(
                          comp().mode === "two-dot" ? "three-dot" : "two-dot"
                        )
                      }
                    >
                      {comp().mode === "two-dot" ? "A..B" : "A...B"}
                    </button>
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      class="glass-btn !p-1"
                      title={t("compareSwap")}
                      onClick={props.onSwap}
                    >
                      <ArrowLeftRight size={11} />
                    </button>
                    <button
                      type="button"
                      class="glass-btn !p-1"
                      title={t("compareExit")}
                      onClick={props.onClose}
                    >
                      <X size={11} />
                    </button>
                  </div>
                </div>

                {/* Base Commit Card */}
                <div
                  class="rounded-lg px-2 py-1.5"
                  style={{ background: "var(--purple-soft)" }}
                >
                  <div class="flex items-center justify-between gap-1.5">
                    <div class="flex min-w-0 items-center gap-1.5">
                      <span
                        class="shrink-0 rounded px-1 py-[0.5px] font-mono text-[9.5px] font-bold"
                        style={{ background: "var(--purple)", color: "#fff" }}
                      >
                        BASE
                      </span>
                      <span class="font-mono text-[11px] font-semibold text-[var(--purple)]">
                        {comp().base.shortOid}
                      </span>
                    </div>
                    <button
                      type="button"
                      class="rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                      title={t("copyHash")}
                      onClick={() => {
                        void navigator.clipboard.writeText(comp().base.oid);
                        notify("info", `Copied ${comp().base.shortOid}`);
                      }}
                    >
                      <Copy size={10} />
                    </button>
                  </div>
                  <div
                    class="mt-0.5 truncate text-[11.5px] font-medium text-[var(--text-primary)] select-text"
                    title={comp().base.summary}
                  >
                    {comp().base.summary}
                  </div>
                  <div class="mt-0.5 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span class="truncate">{comp().base.authorName}</span>
                    <span class="shrink-0">
                      {formatRelativeTime(comp().base.authorTime, prefs().lang)}
                    </span>
                  </div>
                </div>

                <div class="my-0.5 flex justify-center opacity-50">
                  <ArrowDown size={11} />
                </div>

                {/* Target Commit Card */}
                <div
                  class="rounded-lg px-2 py-1.5"
                  style={{ background: "var(--accent-soft)" }}
                >
                  <div class="flex items-center justify-between gap-1.5">
                    <div class="flex min-w-0 items-center gap-1.5">
                      <span
                        class="shrink-0 rounded px-1 py-[0.5px] font-mono text-[9.5px] font-bold"
                        style={{ background: "var(--accent)", color: "#fff" }}
                      >
                        TARGET
                      </span>
                      <span class="font-mono text-[11px] font-semibold text-[var(--accent)]">
                        {comp().target.shortOid}
                      </span>
                    </div>
                    <button
                      type="button"
                      class="rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                      title={t("copyHash")}
                      onClick={() => {
                        void navigator.clipboard.writeText(comp().target.oid);
                        notify("info", `Copied ${comp().target.shortOid}`);
                      }}
                    >
                      <Copy size={10} />
                    </button>
                  </div>
                  <div
                    class="mt-0.5 truncate text-[11.5px] font-medium text-[var(--text-primary)] select-text"
                    title={comp().target.summary}
                  >
                    {comp().target.summary}
                  </div>
                  <div class="mt-0.5 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span class="truncate">{comp().target.authorName}</span>
                    <span class="shrink-0">
                      {formatRelativeTime(comp().target.authorTime, prefs().lang)}
                    </span>
                  </div>
                </div>

                {/* Summary stats bar */}
                <div class="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <span class="text-[var(--text-secondary)]">
                    <strong class="font-semibold text-[var(--text-primary)]">
                      {comp().files.length}
                    </strong>{" "}
                    {t("compareFilesChanged")}
                  </span>
                  <div class="flex items-center gap-2 font-mono text-[10.5px]">
                    <span style={{ color: "var(--success)" }}>+{comp().totalAdditions}</span>
                    <span style={{ color: "var(--danger)" }}>-{comp().totalDeletions}</span>
                    <Show when={comp().aheadCount > 0 || comp().behindCount > 0}>
                      <span class="text-[var(--text-muted)]">
                        {comp().aheadCount > 0 ? `↑${comp().aheadCount}` : ""}
                        {comp().aheadCount > 0 && comp().behindCount > 0 ? " " : ""}
                        {comp().behindCount > 0 ? `↓${comp().behindCount}` : ""}
                      </span>
                    </Show>
                  </div>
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
                    summaryRef?.getBoundingClientRect().height ??
                    148;
                }}
                onDrag={(dy) => {
                  updateLayout(
                    "historyCommitInfoHeight",
                    clampSummaryHeight(startCommitInfoHeight + dy)
                  );
                }}
                onDragEnd={persistLayout}
                onStep={(step) => {
                  const base =
                    layout.historyCommitInfoHeight ??
                    summaryRef?.getBoundingClientRect().height ??
                    148;
                  updateLayout(
                    "historyCommitInfoHeight",
                    clampSummaryHeight(base + step),
                    true
                  );
                }}
                onReset={() => resetLayoutKey("historyCommitInfoHeight")}
              />

              {/* File filter input */}
              <Show when={comp().files.length > 0}>
                <div class="relative mb-1 shrink-0">
                  <Search
                    size={11}
                    class="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 opacity-50"
                  />
                  <input
                    class="glass-input w-full !py-0.5 !pl-6 !pr-2 text-[11px]"
                    placeholder={t("compareFilterFiles")}
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck={false}
                    autocorrect="off"
                    value={fileFilter()}
                    onInput={(e) => setFileFilter(e.currentTarget.value)}
                  />
                </div>
              </Show>

              {/* Changed Files List */}
              <div class="min-h-[60px] flex-1 overflow-y-auto space-y-0.5 pt-0.5">
                <Show
                  when={comp().files.length > 0}
                  fallback={
                    <div class="flex h-full items-center justify-center px-3 text-center text-[11.5px] text-[var(--text-muted)]">
                      {t("compareNoDiff")}
                    </div>
                  }
                >
                  <For each={filteredFiles()}>
                    {(f) => (
                      <div
                        class="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                        style={{
                          background: isSelected(f) ? "var(--accent-soft)" : undefined,
                        }}
                        title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}
                        onClick={() => props.onSelectFile(f)}
                      >
                        <span
                          class="w-3 shrink-0 font-mono text-[10.5px] font-bold"
                          style={{ color: statusColor(f.status) }}
                        >
                          {f.status}
                        </span>
                        <div class="min-w-0 flex-1">
                          <div class="truncate">{f.path}</div>
                          <Show when={f.origPath}>
                            <div class="truncate text-[10px] text-[var(--text-muted)]">
                              ← {f.origPath}
                            </div>
                          </Show>
                        </div>
                        <div class="flex shrink-0 items-center gap-1 font-mono text-[10px]">
                          <Show
                            when={!f.isBinary}
                            fallback={
                              <span
                                class="rounded px-1 text-[9.5px]"
                                style={{
                                  background: "var(--warning-soft)",
                                  color: "var(--warning)",
                                }}
                              >
                                {t("compareBinary")}
                              </span>
                            }
                          >
                            <Show when={f.additions > 0}>
                              <span style={{ color: "var(--success)" }}>+{f.additions}</span>
                            </Show>
                            <Show when={f.deletions > 0}>
                              <span style={{ color: "var(--danger)" }}>-{f.deletions}</span>
                            </Show>
                          </Show>
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </>
          )}
        </Show>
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
          updateLayout(
            "historyMetaWidth",
            clampMetaWidth(layout.historyMetaWidth + step),
            true
          );
        }}
        onReset={() => resetLayoutKey("historyMetaWidth")}
      />

      {/* Right: Hunk Diff Viewer */}
      <div class="min-w-0 flex-1">
        <HunkDiffViewer
          diff={props.fileDiff}
          contextSource={
            props.comparison && props.selectedFile
              ? {
                  kind: "compare",
                  targetOid: props.comparison.target.oid,
                  filePath: props.selectedFile.path,
                }
              : null
          }
          blameRev={blameRev()}
        />
      </div>
    </div>
  );
}

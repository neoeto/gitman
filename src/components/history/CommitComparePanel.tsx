import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import {
  ArrowDown,
  ArrowLeftRight,
  ChevronRight,
  Copy,
  Download,
  FileDiff,
  GitCommitHorizontal,
  GitCompareArrows,
  Loader2,
  Maximize2,
  Minimize2,
  Search,
  Upload,
  X,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { formatRelativeTime } from "@/lib/langLoader";
import type {
  CommitComparison,
  CommitDetail,
  CommitSummary,
  CompareFileChange,
  CompareMode,
  DiffContextSource,
  ParsedDiff,
} from "@/lib/types";
import { activeRepoPath, busyTask, handleError, notify, prefs, t } from "@/stores/appStore";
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
  baseLabel?: string;
  targetLabel?: string;
  selectedFile: CompareFileChange | null;
  fileDiff: ParsedDiff | null;
  activeTab: "files" | "commits";
  maximized: boolean;
  canSyncPull?: boolean;
  canSyncPush?: boolean;
  onTabChange: (tab: "files" | "commits") => void;
  onSelectFile: (file: CompareFileChange) => void;
  onSwap: () => void;
  onModeChange: (mode: CompareMode) => void;
  onToggleMaximize: () => void;
  onSyncPull?: () => void;
  onSyncPush?: () => void;
  onClose: () => void;
}

export function CommitComparePanel(props: CommitComparePanelProps) {
  let detailRowRef: HTMLDivElement | undefined;
  let metaCardRef: HTMLDivElement | undefined;
  let summaryRef: HTMLDivElement | undefined;
  let startMetaWidth = layout.historyMetaWidth;
  let startCommitInfoHeight = 148;

  const [fileFilter, setFileFilter] = createSignal("");
  const [inspectedOid, setInspectedOid] = createSignal<string | null>(null);
  const [inspectedDetail, setInspectedDetail] = createSignal<CommitDetail | null>(null);
  const [inspectedLoading, setInspectedLoading] = createSignal(false);
  const [inspectedFile, setInspectedFile] = createSignal<string | null>(null);
  const [inspectedDiff, setInspectedDiff] = createSignal<ParsedDiff | null>(null);

  let inspectSeq = 0;
  let inspectDiffSeq = 0;

  // Reset inline commit inspection whenever comparison changes
  createEffect(
    on(
      () => props.comparison,
      () => {
        inspectSeq++;
        inspectDiffSeq++;
        setInspectedOid(null);
        setInspectedDetail(null);
        setInspectedLoading(false);
        setInspectedFile(null);
        setInspectedDiff(null);
        setFileFilter("");
      }
    )
  );

  const loadInspectedCommitFile = async (oid: string, path: string) => {
    const p = activeRepoPath();
    if (!p) return;
    setInspectedFile(path);
    const seq = ++inspectDiffSeq;
    try {
      const fd = await ipc.getCommitFileDiff(p, oid, path, prefs().ignoreWhitespace, 3);
      if (seq === inspectDiffSeq) {
        setInspectedDiff(fd);
      }
    } catch (err) {
      if (seq === inspectDiffSeq) handleError(err);
    }
  };

  // Re-fetch inspected commit diff when ignoreWhitespace toggles
  createEffect(
    on(
      () => prefs().ignoreWhitespace,
      () => {
        const oid = inspectedOid();
        const file = inspectedFile();
        if (props.activeTab === "commits" && oid && file) {
          void loadInspectedCommitFile(oid, file);
        }
      },
      { defer: true }
    )
  );

  const toggleInspectCommit = async (commit: CommitSummary) => {
    if (inspectedOid() === commit.oid) {
      inspectSeq++;
      inspectDiffSeq++;
      setInspectedOid(null);
      setInspectedDetail(null);
      setInspectedLoading(false);
      setInspectedFile(null);
      setInspectedDiff(null);
      return;
    }

    const p = activeRepoPath();
    if (!p) return;
    setInspectedOid(commit.oid);
    setInspectedDetail(null);
    setInspectedFile(null);
    setInspectedDiff(null);
    setInspectedLoading(true);
    const seq = ++inspectSeq;
    inspectDiffSeq++;

    try {
      const det = await ipc.getCommitInfo(p, commit.oid);
      if (seq !== inspectSeq) return;
      setInspectedDetail(det);
      if (det.files.length > 0) {
        void loadInspectedCommitFile(commit.oid, det.files[0].path);
      }
    } catch (err) {
      if (seq === inspectSeq) handleError(err);
    } finally {
      if (seq === inspectSeq) setInspectedLoading(false);
    }
  };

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
      Math.max(LAYOUT_LIMITS.historyCommitInfoHeight.min, cardH - 112)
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

  const isInspectingCommit = () =>
    props.activeTab === "commits" && inspectedOid() !== null;

  const activeDiff = () => (isInspectingCommit() ? inspectedDiff() : props.fileDiff);

  const activeContextSource = createMemo<DiffContextSource | null>(() => {
    if (isInspectingCommit()) {
      const oid = inspectedOid();
      const file = inspectedFile();
      if (oid && file) {
        return { kind: "commit", oid, filePath: file };
      }
      return null;
    }
    if (props.comparison && props.selectedFile) {
      return {
        kind: "compare",
        targetOid: props.comparison.target.oid,
        filePath: props.selectedFile.path,
      };
    }
    return null;
  });

  const blameRev = () => {
    if (isInspectingCommit()) {
      return inspectedOid();
    }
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

  const displayRefLabel = (rawLabel: string | undefined, summary: CommitSummary) => {
    const lbl = rawLabel?.trim();
    if (!lbl) return null;
    if (lbl === summary.oid || lbl === summary.shortOid) return null;
    return lbl;
  };

  const totalCommitDiffCount = () => {
    const comp = props.comparison;
    if (!comp) return 0;
    return comp.aheadCount + comp.behindCount;
  };

  const CommitRow = (p: { commit: CommitSummary; accentColor: string }) => {
    const active = () => inspectedOid() === p.commit.oid;
    const det = () => (active() ? inspectedDetail() : null);

    return (
      <div
        class="rounded-lg border transition-colors"
        style={{
          "border-color": active() ? p.accentColor : "transparent",
          background: active() ? "var(--glass-pill-bg)" : undefined,
        }}
      >
        <div
          class="flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
          title={t("compareInspectCommitHint")}
          onClick={() => void toggleInspectCommit(p.commit)}
        >
          <ChevronRight
            size={12}
            class={`mt-0.5 shrink-0 opacity-65 transition-transform ${
              active() ? "rotate-90 opacity-100" : ""
            }`}
          />
          <div class="min-w-0 flex-1">
            <div class="truncate font-medium text-[var(--text-primary)]" title={p.commit.summary}>
              {p.commit.summary}
            </div>
            <div class="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
              <span class="truncate">{p.commit.authorName}</span>
              <span class="shrink-0 font-mono">
                {p.commit.shortOid} · {formatRelativeTime(p.commit.authorTime, prefs().lang)}
              </span>
            </div>
          </div>
        </div>

        <Show when={active()}>
          <div
            class="border-t px-2 py-1.5"
            style={{ "border-color": "var(--divider)" }}
          >
            <Show
              when={!inspectedLoading() && det()}
              fallback={
                <div class="flex items-center gap-1.5 py-1 text-[10.5px] text-[var(--text-muted)]">
                  <Loader2 size={11} class="animate-spin" />
                  <span>{t("compareLoading")}</span>
                </div>
              }
            >
              {(d) => (
                <div class="space-y-0.5">
                  <For each={d().files}>
                    {(cf) => (
                      <div
                        class="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                        style={{
                          background:
                            inspectedFile() === cf.path ? "var(--accent-soft)" : undefined,
                        }}
                        title={cf.path}
                        onClick={() => void loadInspectedCommitFile(d().oid, cf.path)}
                      >
                        <span
                          class="w-3 shrink-0 font-mono text-[10px] font-bold"
                          style={{ color: statusColor(cf.status) }}
                        >
                          {cf.status}
                        </span>
                        <span class="truncate">{cf.path}</span>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </Show>
          </div>
        </Show>
      </div>
    );
  };

  return (
    <div
      ref={detailRowRef}
      class={props.maximized ? "flex min-h-0 flex-1 overflow-hidden" : "flex shrink-0 overflow-hidden"}
      style={
        props.maximized
          ? undefined
          : {
              height: `${(layout.historyDetailRatio * 100).toFixed(2)}%`,
              "min-height": "160px",
              "max-height": "calc(100% - 148px)",
            }
      }
    >
      {/* Left: Comparison Summary + Files / Commits Tabs */}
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
          {(comp) => {
            const baseRefName = () => displayRefLabel(props.baseLabel, comp().base);
            const targetRefName = () => displayRefLabel(props.targetLabel, comp().target);
            return (
              <>
                <div
                  ref={summaryRef}
                  class="shrink-0 overflow-y-auto pb-1.5"
                  style={
                    layout.historyCommitInfoHeight !== null
                      ? {
                          height: `${layout.historyCommitInfoHeight}px`,
                          "max-height": "calc(100% - 104px)",
                        }
                      : { "max-height": "48%" }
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
                        class={`glass-btn !p-1 ${props.maximized ? "!border-[var(--accent)]" : ""}`}
                        title={props.maximized ? t("compareRestore") : t("compareMaximize")}
                        onClick={props.onToggleMaximize}
                      >
                        <Show when={props.maximized} fallback={<Maximize2 size={11} />}>
                          <Minimize2 size={11} />
                        </Show>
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
                          {t("badgeBase")}
                        </span>
                        <Show when={baseRefName()}>
                          {(name) => (
                            <span
                              class="truncate font-mono text-[11px] font-semibold text-[var(--purple)]"
                              title={name()}
                            >
                              {name()}
                            </span>
                          )}
                        </Show>
                        <span class="shrink-0 font-mono text-[10.5px] font-semibold text-[var(--purple)] opacity-85">
                          {comp().base.shortOid}
                        </span>
                      </div>
                      <button
                        type="button"
                        class="rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                        title={t("copyHash")}
                        onClick={() => {
                          void navigator.clipboard.writeText(comp().base.oid);
                          notify("info", `${t("copiedToClipboard")} ${comp().base.shortOid}`);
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
                          {t("badgeTarget")}
                        </span>
                        <Show when={targetRefName()}>
                          {(name) => (
                            <span
                              class="truncate font-mono text-[11px] font-semibold text-[var(--accent)]"
                              title={name()}
                            >
                              {name()}
                            </span>
                          )}
                        </Show>
                        <span class="shrink-0 font-mono text-[10.5px] font-semibold text-[var(--accent)] opacity-85">
                          {comp().target.shortOid}
                        </span>
                      </div>
                      <button
                        type="button"
                        class="rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                        title={t("copyHash")}
                        onClick={() => {
                          void navigator.clipboard.writeText(comp().target.oid);
                          notify("info", `${t("copiedToClipboard")} ${comp().target.shortOid}`);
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

                  {/* Summary stats + quick sync actions */}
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

                  <Show when={(props.canSyncPull && comp().behindCount > 0) || (props.canSyncPush && comp().aheadCount > 0)}>
                    <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Show when={props.canSyncPull && comp().behindCount > 0 && props.onSyncPull}>
                        <button
                          type="button"
                          class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                          style={{ color: "var(--accent)" }}
                          disabled={!!busyTask()}
                          onClick={() => props.onSyncPull?.()}
                        >
                          <Download size={10} />
                          <span>
                            {t("pull")} (↓{comp().behindCount})
                          </span>
                        </button>
                      </Show>
                      <Show when={props.canSyncPush && comp().aheadCount > 0 && props.onSyncPush}>
                        <button
                          type="button"
                          class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                          style={{ color: "var(--success)" }}
                          disabled={!!busyTask()}
                          onClick={() => props.onSyncPush?.()}
                        >
                          <Upload size={10} />
                          <span>
                            {t("push")} (↑{comp().aheadCount})
                          </span>
                        </button>
                      </Show>
                    </div>
                  </Show>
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

                {/* Files / Commits Tab Switcher */}
                <div
                  class="mb-1.5 mt-0.5 grid shrink-0 grid-cols-2 gap-0.5 rounded-lg p-0.5 text-[11px]"
                  style={{ background: "var(--glass-pill-bg)" }}
                >
                  <button
                    type="button"
                    class={`flex items-center justify-center gap-1 rounded-md py-1 cursor-pointer transition-colors ${
                      props.activeTab === "files"
                        ? "font-semibold"
                        : "opacity-70 hover:opacity-100"
                    }`}
                    style={{
                      background:
                        props.activeTab === "files" ? "var(--accent-soft)" : undefined,
                      color:
                        props.activeTab === "files" ? "var(--accent)" : "var(--text-secondary)",
                    }}
                    onClick={() => props.onTabChange("files")}
                  >
                    <FileDiff size={11} />
                    <span>{t("compareTabFiles")}</span>
                    <span class="font-mono text-[10px] opacity-80">({comp().files.length})</span>
                  </button>
                  <button
                    type="button"
                    class={`flex items-center justify-center gap-1 rounded-md py-1 cursor-pointer transition-colors ${
                      props.activeTab === "commits"
                        ? "font-semibold"
                        : "opacity-70 hover:opacity-100"
                    }`}
                    style={{
                      background:
                        props.activeTab === "commits" ? "var(--accent-soft)" : undefined,
                      color:
                        props.activeTab === "commits" ? "var(--accent)" : "var(--text-secondary)",
                    }}
                    onClick={() => props.onTabChange("commits")}
                  >
                    <GitCommitHorizontal size={11} />
                    <span>{t("compareTabCommits")}</span>
                    <span class="font-mono text-[10px] opacity-80">
                      ({totalCommitDiffCount()})
                    </span>
                  </button>
                </div>

                {/* Tab 1: Changed Files */}
                <Show when={props.activeTab === "files"}>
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

                  <div class="min-h-[60px] flex-1 overflow-y-auto space-y-0.5 pt-0.5">
                    <Show
                      when={comp().files.length > 0}
                      fallback={
                        <div class="flex h-full flex-col items-center justify-center gap-2 px-3 text-center text-[11.5px] text-[var(--text-muted)]">
                          <Show
                            when={
                              comp().mode === "three-dot" &&
                              comp().behindCount > 0 &&
                              comp().aheadCount === 0
                            }
                            fallback={<span>{t("compareNoDiff")}</span>}
                          >
                            <span>
                              {t("compareThreeDotBehindHint").replace(
                                "{count}",
                                String(comp().behindCount)
                              )}
                            </span>
                            <button
                              type="button"
                              class="glass-btn !py-1 !px-2.5 text-[11px]"
                              style={{ color: "var(--accent)" }}
                              onClick={() => props.onModeChange("two-dot")}
                            >
                              {t("compareSwitchToTwoDot")}
                            </button>
                          </Show>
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
                </Show>

                {/* Tab 2: Outgoing (Ahead) & Incoming (Behind) Commits */}
                <Show when={props.activeTab === "commits"}>
                  <div class="min-h-[60px] flex-1 overflow-y-auto space-y-2.5 pt-0.5">
                    <Show
                      when={comp().aheadCount > 0 || comp().behindCount > 0}
                      fallback={
                        <div class="flex h-full items-center justify-center px-3 text-center text-[11.5px] text-[var(--text-muted)]">
                          {t("compareNoCommitsDiff")}
                        </div>
                      }
                    >
                      {/* Target-only / Outgoing Commits */}
                      <Show when={comp().aheadCount > 0}>
                        <div class="space-y-1">
                          <div class="flex items-center justify-between gap-2 px-1 text-[10.5px] font-semibold">
                            <span
                              class="inline-flex min-w-0 items-center gap-1"
                              style={{ color: "var(--success)" }}
                              title={
                                props.canSyncPull || props.canSyncPush
                                  ? t("compareOutgoingCommits")
                                  : t("compareOnlyInRef").replace(
                                      "{ref}",
                                      targetRefName() ?? comp().target.shortOid
                                    )
                              }
                            >
                              <span class="truncate">
                                ↑{" "}
                                {props.canSyncPull || props.canSyncPush
                                  ? t("compareOutgoingCommits")
                                  : t("compareOnlyInRef").replace(
                                      "{ref}",
                                      targetRefName() ?? comp().target.shortOid
                                    )}
                              </span>
                              <span
                                class="shrink-0 rounded-full px-1.5 py-[0.5px] font-mono text-[9.5px]"
                                style={{ background: "var(--success-soft)" }}
                              >
                                {comp().aheadCount}
                              </span>
                            </span>
                            <Show when={comp().aheadCount > comp().aheadCommits.length}>
                              <span class="shrink-0 text-[9.5px] font-normal text-[var(--text-muted)]">
                                {t("compareCommitsCapped")}
                              </span>
                            </Show>
                          </div>
                          <For each={comp().aheadCommits}>
                            {(c) => <CommitRow commit={c} accentColor="var(--success)" />}
                          </For>
                        </div>
                      </Show>

                      {/* Base-only / Incoming Commits */}
                      <Show when={comp().behindCount > 0}>
                        <div class="space-y-1">
                          <div class="flex items-center justify-between gap-2 px-1 text-[10.5px] font-semibold">
                            <span
                              class="inline-flex min-w-0 items-center gap-1"
                              style={{ color: "var(--accent)" }}
                              title={
                                props.canSyncPull || props.canSyncPush
                                  ? t("compareIncomingCommits")
                                  : t("compareOnlyInRef").replace(
                                      "{ref}",
                                      baseRefName() ?? comp().base.shortOid
                                    )
                              }
                            >
                              <span class="truncate">
                                ↓{" "}
                                {props.canSyncPull || props.canSyncPush
                                  ? t("compareIncomingCommits")
                                  : t("compareOnlyInRef").replace(
                                      "{ref}",
                                      baseRefName() ?? comp().base.shortOid
                                    )}
                              </span>
                              <span
                                class="shrink-0 rounded-full px-1.5 py-[0.5px] font-mono text-[9.5px]"
                                style={{ background: "var(--accent-soft)" }}
                              >
                                {comp().behindCount}
                              </span>
                            </span>
                            <Show when={comp().behindCount > comp().behindCommits.length}>
                              <span class="shrink-0 text-[9.5px] font-normal text-[var(--text-muted)]">
                                {t("compareCommitsCapped")}
                              </span>
                            </Show>
                          </div>
                          <For each={comp().behindCommits}>
                            {(c) => <CommitRow commit={c} accentColor="var(--accent)" />}
                          </For>
                        </div>
                      </Show>
                    </Show>
                  </div>
                </Show>
              </>
            );
          }}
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
          diff={activeDiff()}
          contextSource={activeContextSource()}
          blameRev={blameRev()}
          maximized={props.maximized}
          onToggleMaximize={props.onToggleMaximize}
        />
      </div>
    </div>
  );
}

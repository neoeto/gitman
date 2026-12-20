import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { Language } from "@codemirror/language";
import { Columns2, Eye, FileSearch, Highlighter, History, Rows3, Undo2, Plus, Minus } from "lucide-solid";
import { getCachedLanguage, loadLanguage } from "@/lib/langLoader";
import { highlightDiffHunks } from "@/lib/syntaxHighlight";
import { buildSplitRows, computeHunksWordDiff } from "@/lib/wordDiff";
import type { ParsedDiff } from "@/lib/types";
import { prefs, setBlameTarget, setFileHistoryTarget, t, updatePrefs } from "@/stores/appStore";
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

interface HunkDiffViewerProps {
  diff: ParsedDiff | null;
  interactive?: boolean;
  staged?: boolean;
  blameRev?: string | null;
  hideFileHistory?: boolean;
  onHunkAction?: (
    hunkIndex: number,
    lineIndices: number[],
    action: "stage" | "unstage" | "discard"
  ) => void;
}

export function HunkDiffViewer(props: HunkDiffViewerProps) {
  const [selectedLines, setSelectedLines] = createSignal<Record<string, boolean>>({});
  const [syntaxLang, setSyntaxLang] = createSignal<Language | null>(null);
  let langLoadSeq = 0;
  let bodyRef: HTMLDivElement | undefined;
  let splitStartRatio = layout.diffSplitRatio;
  let splitWidth = 600;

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

  const highlightedHunks = createMemo(() => {
    const d = props.diff;
    if (!d || d.isBinary || d.hunks.length === 0) return [];
    return highlightDiffHunks(d.hunks, syntaxLang());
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

  return (
    <div class="glass-content flex h-full flex-col overflow-hidden rounded-xl">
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
                  <span class="rounded px-1.5 py-0.5 text-[10px]" style={{ background: "var(--warning-soft)", color: "var(--warning)" }}>
                    Truncated (large file)
                  </span>
                </Show>
              </div>

              <div class="flex shrink-0 items-center gap-1">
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
              </div>
            </div>

            {/* Body */}
            <div ref={bodyRef} class="flex-1 overflow-auto font-mono select-text" style={{ "font-size": `${prefs().fontSize}px` }}>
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

              <For each={d().hunks}>
                {(hunk, hIdx) => {
                  const selCount = () => selectedForHunk(hIdx()).length;
                  return (
                    <div class="mb-2">
                      {/* Hunk header */}
                      <div
                        class="sticky top-0 z-10 flex items-center justify-between gap-2 border-y px-3 py-1 text-[11px]"
                        style={{
                          background: "var(--glass-content-bg)",
                          color: "var(--diff-hunk-text)",
                          "border-color": "var(--divider)",
                        }}
                      >
                        <span class="truncate font-mono">{hunk.header}</span>
                        <Show when={props.interactive && props.onHunkAction}>
                          <div class="flex shrink-0 items-center gap-1">
                            <Show when={!props.staged}>
                              <button
                                class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                                onClick={() => {
                                  props.onHunkAction?.(hIdx(), selectedForHunk(hIdx()), "stage");
                                  clearHunkSelection(hIdx());
                                }}
                              >
                                <Plus size={10} />
                                <span>{selCount() > 0 ? `${t("stageSelected")} (${selCount()})` : t("stageHunk")}</span>
                              </button>
                              <button
                                class="glass-btn glass-btn-danger !py-0.5 !px-1.5 text-[10.5px]"
                                onClick={() => {
                                  props.onHunkAction?.(hIdx(), selectedForHunk(hIdx()), "discard");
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
                                  props.onHunkAction?.(hIdx(), selectedForHunk(hIdx()), "unstage");
                                  clearHunkSelection(hIdx());
                                }}
                              >
                                <Minus size={10} />
                                <span>{selCount() > 0 ? `${t("unstageSelected")} (${selCount()})` : t("unstageHunk")}</span>
                              </button>
                            </Show>
                          </div>
                        </Show>
                      </div>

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
                                      class="w-10 shrink-0 px-2 text-right opacity-55 select-none cursor-pointer"
                                      style={{
                                        background:
                                          line.kind === "add"
                                            ? "var(--diff-add-gutter)"
                                            : line.kind === "del"
                                            ? "var(--diff-del-gutter)"
                                            : undefined,
                                      }}
                                      onClick={() => props.interactive && isChange && toggleLine(hIdx(), lIdx())}
                                    >
                                      {line.oldNo ?? ""}
                                    </td>
                                    <td
                                      class="w-10 shrink-0 px-2 text-right opacity-55 select-none cursor-pointer"
                                      style={{
                                        background:
                                          line.kind === "add"
                                            ? "var(--diff-add-gutter)"
                                            : line.kind === "del"
                                            ? "var(--diff-del-gutter)"
                                            : undefined,
                                      }}
                                      onClick={() => props.interactive && isChange && toggleLine(hIdx(), lIdx())}
                                    >
                                      {line.newNo ?? ""}
                                    </td>
                                    <td
                                      class="w-5 text-center select-none font-bold"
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
                                        tokens={highlightedHunks()[hIdx()]?.[lIdx()]}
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
                              updateLayout(
                                "diffSplitRatio",
                                clampSplitRatio(splitStartRatio + dx / splitWidth)
                              );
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
                                        left?.line.kind === "del" ? "var(--diff-del-bg)" : undefined,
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
                                    <span class="w-8 shrink-0 text-right opacity-50 select-none">
                                      {left?.line.oldNo ?? ""}
                                    </span>
                                    <span>
                                      <Show when={left}>
                                        {(item) => (
                                          <HighlightedLine
                                            tokens={highlightedHunks()[hIdx()]?.[item().lineIdx]}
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
                                        right?.line.kind === "add" ? "var(--diff-add-bg)" : undefined,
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
                                    <span class="w-8 shrink-0 text-right opacity-50 select-none">
                                      {right?.line.newNo ?? ""}
                                    </span>
                                    <span>
                                      <Show when={right}>
                                        {(item) => (
                                          <HighlightedLine
                                            tokens={highlightedHunks()[hIdx()]?.[item().lineIdx]}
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
                  );
                }}
              </For>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}

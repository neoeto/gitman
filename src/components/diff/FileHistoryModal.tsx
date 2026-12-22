import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import type { Language } from "@codemirror/language";
import {
  Copy,
  FileCode2,
  FileDiff,
  FileSearch,
  GitCompareArrows,
  History,
  Maximize2,
  Minimize2,
  X,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { formatRelativeTime, getCachedLanguage, loadLanguage } from "@/lib/langLoader";
import { highlightCodeLines } from "@/lib/syntaxHighlight";
import type { FileHistoryEntry, ParsedDiff } from "@/lib/types";
import {
  activeRepoPath,
  fileHistoryTarget,
  handleError,
  notify,
  prefs,
  setBlameTarget,
  setFileHistoryTarget,
  t,
} from "@/stores/appStore";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";
import { HighlightedLine } from "@/components/common/HighlightedLine";

export function FileHistoryModal() {
  const [entries, setEntries] = createSignal<FileHistoryEntry[]>([]);
  const [hasMore, setHasMore] = createSignal(false);
  const [loadingList, setLoadingList] = createSignal(false);
  const [loadingMore, setLoadingMore] = createSignal(false);

  const [selected, setSelected] = createSignal<FileHistoryEntry | null>(null);
  const [comparePair, setComparePair] = createSignal<{
    base: FileHistoryEntry;
    target: FileHistoryEntry;
  } | null>(null);

  const [viewMode, setViewMode] = createSignal<"diff" | "content">("diff");
  const [diff, setDiff] = createSignal<ParsedDiff | null>(null);
  const [fileContent, setFileContent] = createSignal<string>("");
  const [loadingPreview, setLoadingPreview] = createSignal(false);
  const [maximized, setMaximized] = createSignal(false);
  const [syntaxLang, setSyntaxLang] = createSignal<Language | null>(null);

  let listSeq = 0;
  let previewSeq = 0;
  let langSeq = 0;

  const statusColor = (code: string) => {
    switch (code) {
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

  const loadSinglePreview = async (entry: FileHistoryEntry, mode: "diff" | "content") => {
    const p = activeRepoPath();
    if (!p) return;
    const seq = ++previewSeq;
    setLoadingPreview(true);
    try {
      if (mode === "diff") {
        const d = await ipc.getCommitFileDiff(
          p,
          entry.oid,
          entry.filePath,
          prefs().ignoreWhitespace,
          3
        );
        if (seq === previewSeq) setDiff(d);
      } else {
        if (entry.status === "D") {
          if (seq === previewSeq) setFileContent("");
        } else {
          const text = await ipc.readFileContent(p, entry.filePath, entry.oid);
          if (seq === previewSeq) setFileContent(text);
        }
      }
    } catch (err) {
      if (seq === previewSeq) handleError(err);
    } finally {
      if (seq === previewSeq) setLoadingPreview(false);
    }
  };

  const loadComparePreview = async (base: FileHistoryEntry, target: FileHistoryEntry) => {
    const p = activeRepoPath();
    if (!p) return;
    const seq = ++previewSeq;
    setLoadingPreview(true);
    try {
      const d = await ipc.getCompareFileDiff(
        p,
        base.oid,
        target.oid,
        target.filePath,
        base.filePath !== target.filePath ? base.filePath : null,
        "two-dot",
        prefs().ignoreWhitespace,
        3
      );
      if (seq === previewSeq) setDiff(d);
    } catch (err) {
      if (seq === previewSeq) handleError(err);
    } finally {
      if (seq === previewSeq) setLoadingPreview(false);
    }
  };

  const selectEntry = (entry: FileHistoryEntry) => {
    setComparePair(null);
    setSelected(entry);
    void loadSinglePreview(entry, viewMode());
  };

  const handleEntryClick = (entry: FileHistoryEntry, e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      const anchor = comparePair()?.base ?? selected();
      if (!anchor || anchor.oid === entry.oid) {
        selectEntry(entry);
        return;
      }
      const list = entries();
      const aIdx = list.findIndex((x) => x.oid === anchor.oid);
      const bIdx = list.findIndex((x) => x.oid === entry.oid);
      // Order older -> newer
      const base = aIdx !== -1 && bIdx !== -1 && aIdx < bIdx ? entry : anchor;
      const target = base === entry ? anchor : entry;
      setViewMode("diff");
      setComparePair({ base, target });
      void loadComparePreview(base, target);
      return;
    }
    selectEntry(entry);
  };

  const fetchMore = async () => {
    const tgt = fileHistoryTarget();
    const p = activeRepoPath();
    if (!tgt || !p || loadingMore() || !hasMore()) return;
    setLoadingMore(true);
    try {
      const page = await ipc.getFileHistory(p, tgt.filePath, 100, entries().length);
      setEntries((prev) => [...prev, ...page.entries]);
      setHasMore(page.hasMore);
    } catch (err) {
      handleError(err);
    } finally {
      setLoadingMore(false);
    }
  };

  // Load file history when target changes
  createEffect(() => {
    const tgt = fileHistoryTarget();
    const p = activeRepoPath();
    if (!tgt || !p) {
      setEntries([]);
      setSelected(null);
      setComparePair(null);
      setDiff(null);
      setFileContent("");
      setMaximized(false);
      return;
    }

    const seq = ++listSeq;
    setLoadingList(true);
    setEntries([]);
    setSelected(null);
    setComparePair(null);
    setDiff(null);
    setFileContent("");
    setViewMode("diff");
    setMaximized(false);

    void (async () => {
      try {
        const page = await ipc.getFileHistory(p, tgt.filePath, 100, 0);
        if (seq !== listSeq) return;
        setEntries(page.entries);
        setHasMore(page.hasMore);
        if (page.entries.length > 0) {
          const initial =
            (tgt.initialOid && page.entries.find((e) => e.oid === tgt.initialOid)) ||
            page.entries[0];
          setSelected(initial);
          void loadSinglePreview(initial, "diff");
        }
      } catch (err) {
        if (seq === listSeq) {
          handleError(err);
          setFileHistoryTarget(null);
        }
      } finally {
        if (seq === listSeq) setLoadingList(false);
      }
    })();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (maximized()) {
          setMaximized(false);
        } else {
          setFileHistoryTarget(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  // Reload diff when ignoreWhitespace changes
  createEffect(
    on(
      () => prefs().ignoreWhitespace,
      () => {
        const pair = comparePair();
        if (pair) {
          void loadComparePreview(pair.base, pair.target);
          return;
        }
        const cur = selected();
        if (cur && viewMode() === "diff") {
          void loadSinglePreview(cur, "diff");
        }
      },
      { defer: true }
    )
  );

  // Syntax highlight language for full-file mode
  createEffect(() => {
    const fp = selected()?.filePath ?? fileHistoryTarget()?.filePath;
    const seq = ++langSeq;
    if (!fp) {
      setSyntaxLang(null);
      return;
    }
    const cached = getCachedLanguage(fp);
    if (cached !== undefined) {
      setSyntaxLang(cached);
      return;
    }
    setSyntaxLang(null);
    void loadLanguage(fp).then((lang) => {
      if (seq === langSeq) setSyntaxLang(lang);
    });
  });

  const contentLines = createMemo(() => {
    const text = fileContent();
    if (!text) return [];
    return text.replace(/\r\n/g, "\n").split("\n");
  });

  const highlightedContentLines = createMemo(() => {
    const text = fileContent();
    const lang = syntaxLang();
    if (!text || !lang) return [];
    return highlightCodeLines(text.replace(/\r\n/g, "\n"), lang);
  });

  const switchMode = (next: "diff" | "content") => {
    if (next === viewMode()) return;
    setViewMode(next);
    if (next === "content") {
      setComparePair(null);
    }
    const cur = selected();
    if (cur) {
      void loadSinglePreview(cur, next);
    }
  };

  return (
    <Show when={fileHistoryTarget()}>
      {(tgt) => (
        <Portal>
          <div
            class={`modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 ${
              maximized() ? "p-1.5" : "p-4"
            }`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setFileHistoryTarget(null);
            }}
          >
            <div
              class={`modal-card glass-float glass-refract-rim flex w-full flex-col overflow-hidden ${
                maximized()
                  ? "h-full max-w-none rounded-xl"
                  : "h-[84vh] max-w-6xl rounded-2xl"
              }`}
            >
              {/* Top Header */}
              <div
                class="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-4"
                style={{ "border-color": "var(--divider)" }}
              >
                <div class="flex min-w-0 items-center gap-2">
                  <History size={15} class="shrink-0" style={{ color: "var(--accent)" }} />
                  <span class="shrink-0 text-[13.5px] font-semibold">{t("fileHistory")}:</span>
                  <span
                    class="truncate font-mono text-[12px] text-[var(--text-secondary)]"
                    title={tgt().filePath}
                  >
                    {tgt().filePath}
                  </span>
                  <Show when={entries().length > 0}>
                    <span
                      class="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                      style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                    >
                      {t("fileHistoryRevisions").replace("{count}", String(entries().length))}
                    </span>
                  </Show>
                </div>

                <div class="flex shrink-0 items-center gap-1.5">
                  <div
                    class="flex items-center rounded-lg p-0.5"
                    style={{
                      background: "var(--glass-bg-subtle)",
                      border: "1px solid var(--divider)",
                    }}
                  >
                    <button
                      type="button"
                      class="flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                      style={
                        viewMode() === "diff"
                          ? { background: "var(--accent-soft)", color: "var(--accent)" }
                          : { color: "var(--text-muted)" }
                      }
                      onClick={() => switchMode("diff")}
                    >
                      <FileDiff size={11} />
                      <span>{t("fileHistoryTabDiff")}</span>
                    </button>
                    <button
                      type="button"
                      class="flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                      style={
                        viewMode() === "content"
                          ? { background: "var(--accent-soft)", color: "var(--accent)" }
                          : { color: "var(--text-muted)" }
                      }
                      onClick={() => switchMode("content")}
                    >
                      <FileCode2 size={11} />
                      <span>{t("fileHistoryTabContent")}</span>
                    </button>
                  </div>

                  <Show when={selected()}>
                    {(cur) => (
                      <button
                        type="button"
                        class="glass-btn !py-1 !px-2 text-[11px]"
                        onClick={() => {
                          setBlameTarget({ filePath: cur().filePath, rev: cur().oid });
                        }}
                      >
                        <FileSearch size={11} />
                        <span>{t("blame")}</span>
                      </button>
                    )}
                  </Show>

                  <button
                    type="button"
                    class={`glass-btn !p-1 ${maximized() ? "!border-[var(--accent)]" : ""}`}
                    title={maximized() ? t("restoreDiffView") : t("maximizeDiffView")}
                    onClick={() => setMaximized((v) => !v)}
                  >
                    {maximized() ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                  </button>

                  <button
                    type="button"
                    class="glass-btn !p-1"
                    onClick={() => setFileHistoryTarget(null)}
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

              {/* Split Body */}
              <div class="flex min-h-0 flex-1 overflow-hidden">
                {/* Left: Revision Timeline */}
                <div
                  class="flex w-80 shrink-0 flex-col border-r overflow-hidden"
                  style={{ "border-color": "var(--divider)" }}
                >
                  <div class="px-3 py-1.5 text-[10.5px] text-[var(--text-muted)] border-b" style={{ "border-color": "var(--divider)" }}>
                    {t("fileHistoryCompareHint")}
                  </div>
                  <div class="flex-1 overflow-y-auto p-2 space-y-1">
                    <Show when={loadingList()}>
                      <div class="py-10 text-center text-[12px] text-[var(--text-muted)]">
                        {t("fileHistoryLoading")}
                      </div>
                    </Show>
                    <Show when={!loadingList() && entries().length === 0}>
                      <div class="py-10 text-center text-[12px] text-[var(--text-muted)]">
                        {t("fileHistoryEmpty")}
                      </div>
                    </Show>
                    <For each={entries()}>
                      {(entry) => {
                        const isBase = () => comparePair()?.base.oid === entry.oid;
                        const isTarget = () => comparePair()?.target.oid === entry.oid;
                        const isSelected = () =>
                          !comparePair() && selected()?.oid === entry.oid;
                        return (
                          <div
                            class="rounded-xl px-2.5 py-2 text-[12px] cursor-pointer select-none transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                            style={{
                              background: isBase()
                                ? "var(--purple-soft)"
                                : isTarget() || isSelected()
                                ? "var(--accent-soft)"
                                : undefined,
                            }}
                            onClick={(e) => handleEntryClick(entry, e)}
                          >
                            <div class="flex items-start gap-1.5">
                              <span
                                class="mt-0.5 w-3.5 shrink-0 font-mono text-[10.5px] font-bold text-center"
                                style={{ color: statusColor(entry.status) }}
                              >
                                {entry.status}
                              </span>
                              <div class="min-w-0 flex-1">
                                <div class="flex items-center gap-1">
                                  <Show when={isBase()}>
                                    <span
                                      class="shrink-0 rounded px-1 py-[0.5px] font-mono text-[9px] font-bold"
                                      style={{ background: "var(--purple)", color: "#fff" }}
                                    >
                                      {t("badgeBase")}
                                    </span>
                                  </Show>
                                  <Show when={isTarget()}>
                                    <span
                                      class="shrink-0 rounded px-1 py-[0.5px] font-mono text-[9px] font-bold"
                                      style={{ background: "var(--accent)", color: "#fff" }}
                                    >
                                      {t("badgeTarget")}
                                    </span>
                                  </Show>
                                  <span class="truncate font-medium text-[var(--text-primary)]">
                                    {entry.summary}
                                  </span>
                                </div>
                                <Show when={entry.origPath}>
                                  <div class="mt-0.5 truncate font-mono text-[10px]" style={{ color: "var(--purple)" }}>
                                    {entry.origPath} → {entry.filePath}
                                  </div>
                                </Show>
                                <div class="mt-1 flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
                                  <span class="truncate">{entry.authorName}</span>
                                  <div class="flex shrink-0 items-center gap-2">
                                    <span class="font-mono">{entry.shortOid}</span>
                                    <span>{formatRelativeTime(entry.authorTime, prefs().lang)}</span>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      }}
                    </For>
                    <Show when={hasMore()}>
                      <div class="pt-1 text-center">
                        <button
                          type="button"
                          class="glass-btn !py-1 !px-3 text-[11px]"
                          disabled={loadingMore()}
                          onClick={() => void fetchMore()}
                        >
                          {t("loadMore")}
                        </button>
                      </div>
                    </Show>
                  </div>
                </div>

                {/* Right: Revision Diff / Full File Preview */}
                <div class="flex min-w-0 flex-1 flex-col overflow-hidden p-2.5 gap-2">
                  {/* Compare banner or selected commit strip */}
                  <Show
                    when={comparePair()}
                    fallback={
                      <Show when={selected()}>
                        {(cur) => (
                          <div class="glass-card flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11.5px]">
                            <div class="min-w-0">
                              <div class="font-semibold truncate select-text">{cur().summary}</div>
                              <div class="mt-0.5 flex items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                                <span>{cur().authorName}</span>
                                <span>·</span>
                                <span class="font-mono">{cur().shortOid}</span>
                                <span>·</span>
                                <span>{formatRelativeTime(cur().authorTime, prefs().lang)}</span>
                                <Show when={cur().filePath !== tgt().filePath}>
                                  <span class="font-mono text-[var(--purple)]">({cur().filePath})</span>
                                </Show>
                              </div>
                            </div>
                            <button
                              type="button"
                              class="glass-btn !p-1 shrink-0"
                              title={t("copyHash")}
                              onClick={() => {
                                void navigator.clipboard.writeText(cur().oid);
                                notify("info", `${t("copiedToClipboard")} ${cur().shortOid}`);
                              }}
                            >
                              <Copy size={11} />
                            </button>
                          </div>
                        )}
                      </Show>
                    }
                  >
                    {(pair) => (
                      <div
                        class="glass-card flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11.5px]"
                        style={{ "border-color": "var(--purple)" }}
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <GitCompareArrows size={14} class="shrink-0" style={{ color: "var(--purple)" }} />
                          <span class="font-medium shrink-0">{t("fileHistoryComparing")}:</span>
                          <span class="font-mono text-[var(--purple)]">{pair().base.shortOid}</span>
                          <span class="opacity-50">→</span>
                          <span class="font-mono text-[var(--accent)]">{pair().target.shortOid}</span>
                        </div>
                        <button
                          type="button"
                          class="glass-btn !py-0.5 !px-2 text-[11px] shrink-0"
                          onClick={() => {
                            const cur = pair().target;
                            selectEntry(cur);
                          }}
                        >
                          {t("fileHistoryExitCompare")}
                        </button>
                      </div>
                    )}
                  </Show>

                  {/* Preview Content */}
                  <div class="min-h-0 flex-1 overflow-hidden">
                    <Show
                      when={viewMode() === "diff" || comparePair() !== null}
                      fallback={
                        <div
                          class="glass-content h-full overflow-auto rounded-xl font-mono select-text"
                          style={{ "font-size": `${prefs().fontSize}px` }}
                        >
                          <Show
                            when={!loadingPreview()}
                            fallback={
                              <div class="p-8 text-center text-[var(--text-muted)]">
                                {t("fileHistoryLoading")}
                              </div>
                            }
                          >
                            <table class="w-full border-collapse">
                              <tbody>
                                <For each={contentLines()}>
                                  {(line, idx) => (
                                    <tr class="hover:bg-black/5 dark:hover:bg-white/5">
                                      <td
                                        class="w-12 border-r px-2 text-right opacity-45 select-none"
                                        style={{ "border-color": "var(--divider)" }}
                                      >
                                        {idx() + 1}
                                      </td>
                                      <td class="whitespace-pre pl-3 pr-4 text-[var(--text-primary)]">
                                        <HighlightedLine
                                          tokens={highlightedContentLines()[idx()]}
                                          fallback={line}
                                        />
                                      </td>
                                    </tr>
                                  )}
                                </For>
                              </tbody>
                            </table>
                          </Show>
                        </div>
                      }
                    >
                      <HunkDiffViewer
                        diff={diff()}
                        contextSource={
                          comparePair()
                            ? {
                                kind: "compare",
                                targetOid: comparePair()!.target.oid,
                                filePath: comparePair()!.target.filePath,
                              }
                            : selected()
                            ? {
                                kind: "commit",
                                oid: selected()!.oid,
                                filePath: selected()!.filePath,
                              }
                            : null
                        }
                        blameRev={comparePair()?.target.oid ?? selected()?.oid ?? null}
                        maximized={maximized()}
                        onToggleMaximize={() => setMaximized((v) => !v)}
                        hideFileHistory
                      />
                    </Show>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </Show>
  );
}

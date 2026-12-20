import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { Language } from "@codemirror/language";
import { History, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { formatRelativeTime, getCachedLanguage, loadLanguage } from "@/lib/langLoader";
import { highlightCodeLines } from "@/lib/syntaxHighlight";
import type { BlameLine } from "@/lib/types";
import {
  activeRepoPath,
  blameTarget,
  handleError,
  prefs,
  setBlameTarget,
  setFileHistoryTarget,
  t,
} from "@/stores/appStore";
import { HighlightedLine } from "@/components/common/HighlightedLine";

export function BlameModal() {
  const [lines, setLines] = createSignal<BlameLine[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [syntaxLang, setSyntaxLang] = createSignal<Language | null>(null);
  let langLoadSeq = 0;

  createEffect(() => {
    const filePath = blameTarget()?.filePath;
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

  const highlightedLines = createMemo(() => {
    const list = lines();
    if (list.length === 0) return [];
    const lang = syntaxLang();
    if (!lang) return [];
    return highlightCodeLines(list.map((l) => l.content).join("\n"), lang);
  });

  createEffect(async () => {
    const tgt = blameTarget();
    const p = activeRepoPath();
    if (!tgt || !p) return;
    setLoading(true);
    try {
      const list = await ipc.getBlame(p, tgt.filePath, tgt.rev ?? null);
      setLines(list);
    } catch (err) {
      handleError(err);
      setBlameTarget(null);
    } finally {
      setLoading(false);
    }
  });

  const ageTint = (unixSec: number) => {
    const days = Math.max(0, (Date.now() / 1000 - unixSec) / 86400);
    if (days < 7) return "rgba(14, 165, 233, 0.22)";
    if (days < 60) return "rgba(14, 165, 233, 0.12)";
    if (days < 180) return "rgba(14, 165, 233, 0.06)";
    return "transparent";
  };

  return (
    <Show when={blameTarget()}>
      {(tgt) => (
        <div class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4">
          <div class="modal-card glass-float flex h-[82vh] w-full max-w-5xl flex-col rounded-2xl overflow-hidden">
            <div class="flex h-11 shrink-0 items-center justify-between border-b px-4" style={{ "border-color": "var(--divider)" }}>
              <div class="flex items-center gap-2 font-semibold text-[13.5px]">
                <History size={15} style={{ color: "var(--accent)" }} />
                <span>{t("blame")}:</span>
                <span class="font-mono text-[12.5px] opacity-80">{tgt().filePath}</span>
              </div>
              <div class="flex items-center gap-1.5">
                <button
                  class="glass-btn !py-1 !px-2 text-[11px]"
                  onClick={() => {
                    const fp = tgt().filePath;
                    const rev = tgt().rev ?? null;
                    setBlameTarget(null);
                    setFileHistoryTarget({ filePath: fp, initialOid: rev });
                  }}
                >
                  <History size={11} />
                  <span>{t("fileHistory")}</span>
                </button>
                <button class="glass-btn !p-1" onClick={() => setBlameTarget(null)}>
                  <X size={14} />
                </button>
              </div>
            </div>
            <div class="flex-1 overflow-auto font-mono select-text" style={{ "font-size": `${prefs().fontSize}px` }}>
              <Show when={loading()}>
                <div class="p-8 text-center text-[var(--text-muted)]">Loading blame annotations...</div>
              </Show>
              <Show when={!loading()}>
                <table class="w-full border-collapse">
                  <tbody>
                    <For each={lines()}>
                      {(line, idx) => {
                        const sameAsPrev = () => idx() > 0 && lines()[idx() - 1].oid === line.oid;
                        return (
                          <tr class="hover:bg-black/5 dark:hover:bg-white/5">
                            <td
                              class="w-48 shrink-0 px-2 py-[1px] text-[10.5px] truncate border-r"
                              style={{
                                background: ageTint(line.authorTime),
                                "border-color": "var(--divider)",
                              }}
                              title={line.summary}
                            >
                              <Show when={!sameAsPrev()}>
                                <span class="font-mono text-[var(--accent)] mr-1.5">{line.shortOid}</span>
                                <span class="text-[var(--text-secondary)] mr-1.5">{line.author}</span>
                                <span class="text-[var(--text-muted)]">{formatRelativeTime(line.authorTime, prefs().lang)}</span>
                              </Show>
                            </td>
                            <td class="w-10 px-2 text-right opacity-45 select-none">{line.lineNo}</td>
                            <td class="whitespace-pre pr-4 text-[var(--text-primary)]">
                              <HighlightedLine
                                tokens={highlightedLines()[idx()]}
                                fallback={line.content}
                              />
                            </td>
                          </tr>
                        );
                      }}
                    </For>
                  </tbody>
                </table>
              </Show>
            </div>
          </div>
        </div>
      )}
    </Show>
  );
}

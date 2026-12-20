import { createMemo, createSignal, For, Show } from "solid-js";
import { ChevronRight, Copy, Search, Terminal, Trash2, X } from "lucide-solid";
import {
  clearGitLogs,
  consoleOpen,
  gitLogs,
  notify,
  setConsoleOpen,
  t,
} from "@/stores/appStore";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

type ConsoleFilter = "all" | "writes" | "errors";

export function GitConsoleDrawer() {
  const [filter, setFilter] = createSignal<ConsoleFilter>("all");
  const [search, setSearch] = createSignal("");
  const [expandedIds, setExpandedIds] = createSignal<Set<number>>(new Set());
  let startHeight = layout.consoleHeight;

  const clampConsoleHeight = (next: number) =>
    Math.round(
      clampNumber(
        next,
        LAYOUT_LIMITS.consoleHeight.min,
        Math.min(LAYOUT_LIMITS.consoleHeight.max, Math.floor(window.innerHeight * 0.55))
      )
    );

  const filteredLogs = createMemo(() => {
    const mode = filter();
    const q = search().trim().toLowerCase();
    // Show newest commands at top for immediate visibility
    const list = [...gitLogs()].reverse();
    return list.filter((entry) => {
      if (mode === "writes" && !entry.isWrite) return false;
      if (mode === "errors" && entry.exitCode === 0) return false;
      if (q) {
        return (
          entry.command.toLowerCase().includes(q) ||
          entry.stderr.toLowerCase().includes(q) ||
          entry.stdout.toLowerCase().includes(q)
        );
      }
      return true;
    });
  });

  const errorCount = createMemo(() => gitLogs().filter((e) => e.exitCode !== 0).length);

  const toggleExpand = (id: number) => {
    const next = new Set(expandedIds());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpandedIds(next);
  };

  const formatTime = (ms: number) => {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  return (
    <Show when={consoleOpen()}>
      <div class="relative z-20 flex shrink-0 flex-col px-2">
        <ResizeHandle
          orientation="horizontal"
          variant="gap"
          title={t("resizeHeightHint")}
          onDragStart={() => {
            startHeight = layout.consoleHeight;
          }}
          onDrag={(dy) => {
            updateLayout("consoleHeight", clampConsoleHeight(startHeight - dy));
          }}
          onDragEnd={persistLayout}
          onStep={(step) => {
            updateLayout("consoleHeight", clampConsoleHeight(layout.consoleHeight - step), true);
          }}
          onReset={() => resetLayoutKey("consoleHeight")}
        />

        <div
          class="glass-content slide-bottom-opening mb-1.5 flex flex-col overflow-hidden rounded-xl"
          style={{ height: `${layout.consoleHeight}px` }}
        >
          {/* Console Header Toolbar */}
          <div
            class="flex h-8 shrink-0 items-center justify-between gap-2 border-b px-2.5 text-[11.5px]"
            style={{ "border-color": "var(--divider)" }}
          >
            <div class="flex items-center gap-2">
              <span class="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <Terminal size={12.5} style={{ color: "var(--accent)" }} />
                {t("gitConsole")}
              </span>
              <div
                class="flex items-center rounded-md p-0.5 text-[10.5px]"
                style={{
                  background: "var(--glass-bg-subtle)",
                  border: "1px solid var(--divider)",
                }}
              >
                <button
                  type="button"
                  class="rounded px-1.5 py-[1px] cursor-pointer transition-colors"
                  style={
                    filter() === "all"
                      ? { background: "var(--accent-soft)", color: "var(--accent)" }
                      : { color: "var(--text-muted)" }
                  }
                  onClick={() => setFilter("all")}
                >
                  {t("gitConsoleAll")} ({gitLogs().length})
                </button>
                <button
                  type="button"
                  class="rounded px-1.5 py-[1px] cursor-pointer transition-colors"
                  style={
                    filter() === "writes"
                      ? { background: "var(--purple-soft)", color: "var(--purple)" }
                      : { color: "var(--text-muted)" }
                  }
                  onClick={() => setFilter("writes")}
                >
                  {t("gitConsoleWrites")}
                </button>
                <button
                  type="button"
                  class="rounded px-1.5 py-[1px] cursor-pointer transition-colors"
                  style={
                    filter() === "errors"
                      ? { background: "var(--danger-soft)", color: "var(--danger)" }
                      : { color: errorCount() > 0 ? "var(--danger)" : "var(--text-muted)" }
                  }
                  onClick={() => setFilter("errors")}
                >
                  {t("gitConsoleErrors")}
                  <Show when={errorCount() > 0}> ({errorCount()})</Show>
                </button>
              </div>
            </div>

            <div class="flex items-center gap-1.5">
              <div class="relative flex items-center">
                <Search size={11} class="pointer-events-none absolute left-2 opacity-50" />
                <input
                  class="glass-input w-44 !py-0.5 !pl-6 text-[11px]"
                  placeholder={t("gitConsoleSearch")}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={search()}
                  onInput={(e) => setSearch(e.currentTarget.value)}
                />
              </div>
              <button
                type="button"
                class="glass-btn !py-0.5 !px-1.5 text-[11px]"
                title={t("gitConsoleClear")}
                onClick={() => {
                  setExpandedIds(new Set<number>());
                  void clearGitLogs();
                }}
              >
                <Trash2 size={11} />
              </button>
              <button
                type="button"
                class="glass-btn !p-0.5"
                title={t("close")}
                onClick={() => setConsoleOpen(false)}
              >
                <X size={12} />
              </button>
            </div>
          </div>

          {/* Log Rows */}
          <div class="flex-1 overflow-y-auto p-1.5 font-mono text-[11px] space-y-0.5">
            <Show
              when={filteredLogs().length > 0}
              fallback={
                <div class="py-8 text-center font-sans text-[12px] text-[var(--text-muted)]">
                  {t("gitConsoleEmpty")}
                </div>
              }
            >
              <For each={filteredLogs()}>
                {(entry) => {
                  const isError = () => entry.exitCode !== 0;
                  const isOpen = () => expandedIds().has(entry.id);
                  const hasOutput = () => entry.stdout.length > 0 || entry.stderr.length > 0;
                  return (
                    <div
                      class="rounded-lg border border-transparent transition-colors"
                      style={{
                        background: isError()
                          ? "var(--danger-soft)"
                          : isOpen()
                          ? "var(--glass-bg-subtle)"
                          : undefined,
                        "border-color": isOpen() ? "var(--divider)" : undefined,
                      }}
                    >
                      <div
                        class="group flex items-center gap-2 rounded-lg px-2 py-1 cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                        onClick={() => toggleExpand(entry.id)}
                      >
                        <ChevronRight
                          size={11}
                          class={`chevron-rot shrink-0 opacity-60 ${isOpen() ? "open" : ""}`}
                        />
                        <span
                          class="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{
                            background: isError()
                              ? "var(--danger)"
                              : entry.isWrite
                              ? "var(--accent)"
                              : "var(--success)",
                          }}
                        />
                        <span class="shrink-0 text-[10px] opacity-55">
                          {formatTime(entry.timestamp)}
                        </span>
                        <span
                          class={`truncate flex-1 ${
                            entry.isWrite ? "font-semibold text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
                          }`}
                          title={entry.command}
                        >
                          {entry.command}
                        </span>
                        <Show when={isError()}>
                          <span
                            class="shrink-0 rounded px-1 py-[0.5px] text-[9.5px] font-bold"
                            style={{ background: "var(--danger)", color: "#fff" }}
                          >
                            exit {entry.exitCode}
                          </span>
                        </Show>
                        <span class="shrink-0 text-[10px] opacity-55">
                          {entry.durationMs}ms
                        </span>
                        <button
                          type="button"
                          class="hidden group-hover:inline-flex rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                          title={t("gitConsoleCopyCmd")}
                          onClick={(e) => {
                            e.stopPropagation();
                            void navigator.clipboard.writeText(entry.command);
                            notify("info", `${t("copiedToClipboard")}: ${entry.command}`);
                          }}
                        >
                          <Copy size={10.5} />
                        </button>
                      </div>

                      <Show when={isOpen()}>
                        <div
                          class="border-t px-3 py-2 text-[10.5px] select-text space-y-1.5"
                          style={{ "border-color": "var(--divider)" }}
                        >
                          <Show when={entry.cwd}>
                            <div class="text-[10px] text-[var(--text-muted)]">
                              cwd: {entry.cwd}
                            </div>
                          </Show>
                          <Show when={entry.stderr}>
                            <pre
                              class="whitespace-pre-wrap break-all rounded-md p-2"
                              style={{
                                background: "var(--danger-soft)",
                                color: "var(--danger)",
                              }}
                            >
                              {entry.stderr}
                            </pre>
                          </Show>
                          <Show when={entry.stdout}>
                            <pre
                              class="max-h-40 overflow-y-auto whitespace-pre-wrap break-all rounded-md p-2 text-[var(--text-secondary)]"
                              style={{ background: "var(--glass-bg-subtle)" }}
                            >
                              {entry.stdout}
                            </pre>
                          </Show>
                          <Show when={!hasOutput()}>
                            <div class="italic text-[var(--text-muted)]">
                              {t("gitConsoleNoOutput")}
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}

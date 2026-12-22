import { createEffect, createSignal, on, onCleanup, Show, untrack } from "solid-js";
import { Terminal as XTerm, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  Maximize2,
  Minimize2,
  RotateCcw,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import type { TerminalExitEvent } from "@/lib/types";
import {
  activeRepoPath,
  handleError,
  prefs,
  setTerminalMaximized,
  setTerminalOpen,
  t,
  terminalMaximized,
  terminalOpen,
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

const LIGHT_THEME: ITheme = {
  background: "rgba(0, 0, 0, 0)",
  foreground: "#1e293b",
  cursor: "#0284c7",
  cursorAccent: "#ffffff",
  selectionBackground: "rgba(2, 132, 199, 0.22)",
  scrollbarSliderBackground: "rgba(15, 23, 42, 0.15)",
  scrollbarSliderHoverBackground: "rgba(2, 132, 199, 0.52)",
  scrollbarSliderActiveBackground: "rgba(2, 132, 199, 0.78)",
  black: "#0f172a",
  red: "#dc2626",
  green: "#16a34a",
  yellow: "#ca8a04",
  blue: "#2563eb",
  magenta: "#9333ea",
  cyan: "#0891b2",
  white: "#475569",
  brightBlack: "#64748b",
  brightRed: "#ef4444",
  brightGreen: "#22c55e",
  brightYellow: "#eab308",
  brightBlue: "#3b82f6",
  brightMagenta: "#a855f7",
  brightCyan: "#06b6d4",
  brightWhite: "#1e293b",
};

const DARK_THEME: ITheme = {
  background: "rgba(0, 0, 0, 0)",
  foreground: "#e2e8f0",
  cursor: "#38bdf8",
  cursorAccent: "#0f172a",
  selectionBackground: "rgba(56, 189, 248, 0.28)",
  scrollbarSliderBackground: "rgba(226, 232, 240, 0.16)",
  scrollbarSliderHoverBackground: "rgba(56, 189, 248, 0.55)",
  scrollbarSliderActiveBackground: "rgba(56, 189, 248, 0.78)",
  black: "#1e293b",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#facc15",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#cbd5e1",
  brightBlack: "#64748b",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde047",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#f8fafc",
};

function resolveIsDark(): boolean {
  const mode = prefs().theme;
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

function getTerminalFontSize(base?: number): number {
  return Math.max(10, Math.min(16, (base || 12) - 1));
}

const SESSION_ID = "gitman-main-terminal";

export function TerminalDrawer() {
  let hostRef: HTMLDivElement | undefined;
  let term: XTerm | null = null;
  let fitAddon: FitAddon | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let unlistenExit: UnlistenFn | null = null;
  let fitRaf = 0;
  let startHeight = layout.terminalHeight;
  let spawnSeq = 0;
  let sessionAlive = false;

  const [sessionCwd, setSessionCwd] = createSignal<string | null>(null);
  const [shellName, setShellName] = createSignal<string>("");
  const [exited, setExited] = createSignal(false);
  const [starting, setStarting] = createSignal(false);

  const clampTerminalHeight = (next: number) =>
    Math.round(
      clampNumber(
        next,
        LAYOUT_LIMITS.terminalHeight.min,
        Math.min(LAYOUT_LIMITS.terminalHeight.max, Math.floor(window.innerHeight * 0.72))
      )
    );

  const syncTheme = () => {
    if (!term) return;
    term.options.theme = resolveIsDark() ? DARK_THEME : LIGHT_THEME;
  };

  const fitAndResize = () => {
    if (fitRaf) return;
    fitRaf = requestAnimationFrame(() => {
      fitRaf = 0;
      if (!term || !fitAddon || !hostRef || !untrack(terminalOpen)) return;
      if (hostRef.clientWidth < 40 || hostRef.clientHeight < 24) return;
      try {
        fitAddon.fit();
        if (sessionAlive && term.cols >= 2 && term.rows >= 2) {
          void ipc.terminalResize(SESSION_ID, term.cols, term.rows).catch(() => {});
        }
      } catch {
        // Ignore transient fit errors while container is animating
      }
    });
  };

  const ensureTerminalMounted = () => {
    if (term || !hostRef) return;

    const fontSize = getTerminalFontSize(prefs().fontSize);
    term = new XTerm({
      allowTransparency: true,
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily:
        '"SF Mono", "JetBrains Mono", "Cascadia Mono", ui-monospace, Menlo, Monaco, Consolas, monospace',
      fontSize,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: resolveIsDark() ? DARK_THEME : LIGHT_THEME,
      macOptionIsMeta: true,
    });

    fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(hostRef);

    // Let Cmd+C copy active selection; otherwise behave as standard terminal keystroke
    term.attachCustomKeyEventHandler((e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "c") {
        const sel = term?.getSelection();
        if (sel && sel.length > 0 && e.metaKey) {
          void navigator.clipboard.writeText(sel);
          return false;
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "`") {
        return false;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        return false;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        return false;
      }
      return true;
    });

    term.onData((data) => {
      if (!sessionAlive) return;
      void ipc.terminalWrite(SESSION_ID, data).catch(() => {});
    });

    resizeObserver = new ResizeObserver(() => {
      fitAndResize();
    });
    resizeObserver.observe(hostRef);
  };

  const startSession = async (targetCwd: string | null) => {
    ensureTerminalMounted();
    if (!term || !fitAddon) return;

    const seq = ++spawnSeq;
    setStarting(true);
    setExited(false);
    sessionAlive = false;

    try {
      if (hostRef && hostRef.clientWidth >= 40 && hostRef.clientHeight >= 24) {
        try {
          fitAddon.fit();
        } catch {
          // ignore
        }
      }
      const cols = Math.max(20, term.cols || 80);
      const rows = Math.max(5, term.rows || 14);

      term.reset();
      const info = await ipc.terminalCreate(SESSION_ID, targetCwd, cols, rows, (chunk) => {
        if (seq !== spawnSeq || !term) return;
        term.write(chunk);
      });
      if (seq !== spawnSeq) {
        return;
      }
      sessionAlive = true;
      setSessionCwd(info.cwd);
      setShellName(info.shell);
      requestAnimationFrame(() => {
        fitAndResize();
        term?.focus();
      });
    } catch (err) {
      if (seq === spawnSeq) {
        sessionAlive = false;
        setExited(true);
        handleError(err);
      }
    } finally {
      if (seq === spawnSeq) {
        setStarting(false);
      }
    }
  };

  const restartInCurrentRepo = () => {
    const cwd = untrack(activeRepoPath);
    void startSession(cwd);
  };

  const handleClear = () => {
    term?.clear();
    term?.focus();
  };

  const handleToggleMaximize = () => {
    setTerminalMaximized((v) => !v);
  };

  // Lazily create terminal on first open, and focus/fit on subsequent opens
  createEffect(
    on(terminalOpen, (isOpen) => {
      if (!isOpen) return;
      ensureTerminalMounted();
      requestAnimationFrame(() => {
        if (!sessionAlive && !untrack(starting)) {
          void startSession(untrack(activeRepoPath));
        } else {
          fitAndResize();
          term?.focus();
        }
      });
    })
  );

  // Re-fit & re-focus whenever maximize state toggles while open
  createEffect(
    on(
      terminalMaximized,
      () => {
        if (!untrack(terminalOpen)) return;
        requestAnimationFrame(() => {
          fitAndResize();
          term?.focus();
        });
      },
      { defer: true }
    )
  );

  // Sync theme with app preference
  createEffect(
    on(
      () => prefs().theme,
      () => syncTheme(),
      { defer: true }
    )
  );

  // Sync font size with app preference
  createEffect(
    on(
      () => prefs().fontSize,
      (size) => {
        if (!term) return;
        term.options.fontSize = getTerminalFontSize(size);
        fitAndResize();
      },
      { defer: true }
    )
  );

  // Listen for OS dark/light theme switches and shell exit events
  createEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onSchemeChange = () => {
      if (prefs().theme === "system") syncTheme();
    };
    mq.addEventListener("change", onSchemeChange);

    let disposed = false;
    void listen<TerminalExitEvent>("terminal-exit", (ev) => {
      if (disposed || ev.payload.sessionId !== SESSION_ID) return;
      sessionAlive = false;
      setExited(true);
      const code = ev.payload.exitCode;
      term?.writeln(
        `\r\n\x1b[90m[${t("terminalExited")}${code !== null && code !== undefined ? ` (${code})` : ""}]\x1b[0m`
      );
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlistenExit = fn;
      }
    });

    onCleanup(() => {
      disposed = true;
      mq.removeEventListener("change", onSchemeChange);
      if (unlistenExit) {
        unlistenExit();
        unlistenExit = null;
      }
    });
  });

  onCleanup(() => {
    spawnSeq++;
    if (fitRaf) cancelAnimationFrame(fitRaf);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (sessionAlive) {
      sessionAlive = false;
      void ipc.terminalClose(SESSION_ID).catch(() => {});
    }
    term?.dispose();
    term = null;
    fitAddon = null;
  });

  const cwdMismatch = () => {
    const repo = activeRepoPath();
    const cur = sessionCwd();
    return Boolean(repo && cur && repo !== cur);
  };

  const displayCwd = () => sessionCwd() || activeRepoPath() || "";

  return (
    <div
      class={
        terminalOpen()
          ? terminalMaximized()
            ? "relative z-20 flex min-h-0 flex-1 flex-col px-2 pt-2"
            : "relative z-20 flex shrink-0 flex-col px-2"
          : "hidden"
      }
    >
      <Show when={terminalOpen() && !terminalMaximized()}>
        <ResizeHandle
          orientation="horizontal"
          variant="gap"
          title={t("resizeHeightHint")}
          onDragStart={() => {
            startHeight = layout.terminalHeight;
          }}
          onDrag={(dy) => {
            updateLayout("terminalHeight", clampTerminalHeight(startHeight - dy));
          }}
          onDragEnd={() => {
            persistLayout();
            fitAndResize();
          }}
          onStep={(step) => {
            updateLayout("terminalHeight", clampTerminalHeight(layout.terminalHeight - step), true);
            fitAndResize();
          }}
          onReset={() => {
            resetLayoutKey("terminalHeight");
            fitAndResize();
          }}
        />
      </Show>

      <div
        class={`glass-content slide-bottom-opening mb-1.5 flex flex-col overflow-hidden rounded-xl ${
          terminalMaximized() ? "min-h-0 flex-1" : ""
        }`}
        style={
          terminalMaximized()
            ? undefined
            : { height: `${layout.terminalHeight}px` }
        }
      >
        {/* Terminal Header Toolbar */}
        <div
          class="flex h-8 shrink-0 items-center justify-between gap-2 border-b px-2.5 text-[11.5px]"
          style={{ "border-color": "var(--divider)" }}
        >
          <div class="flex min-w-0 items-center gap-2">
            <span class="flex shrink-0 items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <SquareTerminal size={12.5} style={{ color: "var(--accent)" }} />
              {t("terminal")}
            </span>
            <Show when={shellName()}>
              <span
                class="shrink-0 rounded px-1.5 py-[0.5px] font-mono text-[10px]"
                style={{
                  background: "var(--glass-bg-subtle)",
                  color: "var(--text-muted)",
                  border: "1px solid var(--divider)",
                }}
              >
                {shellName()}
              </span>
            </Show>
            <Show when={displayCwd()}>
              <span
                class="truncate font-mono text-[10.5px] text-[var(--text-muted)]"
                title={displayCwd()}
              >
                {displayCwd()}
              </span>
            </Show>
            <Show when={exited()}>
              <span
                class="shrink-0 rounded px-1.5 py-[0.5px] text-[10px] font-medium"
                style={{
                  background: "var(--danger-soft)",
                  color: "var(--danger)",
                }}
              >
                {t("terminalExited")}
              </span>
            </Show>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <Show when={cwdMismatch()}>
              <button
                type="button"
                class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                title={activeRepoPath() ?? ""}
                onClick={restartInCurrentRepo}
              >
                <RotateCcw size={10.5} />
                <span>{t("terminalSwitchToRepo")}</span>
              </button>
            </Show>
            <button
              type="button"
              class="glass-btn !py-0.5 !px-1.5 text-[11px]"
              title={t("terminalRestart")}
              onClick={restartInCurrentRepo}
            >
              <RotateCcw size={11} />
            </button>
            <button
              type="button"
              class="glass-btn !py-0.5 !px-1.5 text-[11px]"
              title={t("terminalClear")}
              onClick={handleClear}
            >
              <Trash2 size={11} />
            </button>
            <button
              type="button"
              class="glass-btn !py-0.5 !px-1.5 text-[11px]"
              title={terminalMaximized() ? t("terminalRestore") : t("terminalMaximize")}
              onClick={handleToggleMaximize}
            >
              <Show when={terminalMaximized()} fallback={<Maximize2 size={11} />}>
                <Minimize2 size={11} />
              </Show>
            </button>
            <button
              type="button"
              class="glass-btn !p-0.5"
              title={t("close")}
              onClick={() => {
                setTerminalOpen(false);
                setTerminalMaximized(false);
              }}
            >
              <X size={12} />
            </button>
          </div>
        </div>

        {/* xterm viewport */}
        <div
          ref={hostRef}
          class="terminal-host min-h-0 flex-1 overflow-hidden px-2 py-1.5"
          onClick={() => term?.focus()}
        />
      </div>
    </div>
  );
}

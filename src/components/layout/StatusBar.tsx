import { createSignal, Show } from "solid-js";
import { GitCompareArrows, Loader2, SquareTerminal, Terminal, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import {
  activeRepoPath,
  busyTask,
  consoleOpen,
  consoleUnreadErrors,
  gitEnv,
  openCompareWithRemote,
  repoStatus,
  resolveRemoteRefForLocal,
  t,
  terminalOpen,
  toggleGitConsole,
  toggleTerminal,
} from "@/stores/appStore";
import {
  ContextMenu,
  type ContextMenuHeader,
  preventContextMenuSelection,
} from "@/components/common/ContextMenu";
import { buildRepoSyncMenuItems } from "@/components/common/repoContextItems";

export function StatusBar() {
  const [branchMenu, setBranchMenu] = createSignal<{ x: number; y: number } | null>(null);

  const branchMenuHeader = (): ContextMenuHeader | undefined => {
    const p = activeRepoPath();
    if (!p) return undefined;
    const branch = repoStatus()?.branch;
    if (branch) {
      return { badge: t("badgeBranch"), badgeColor: "var(--accent)", title: branch };
    }
    const name = p.split(/[\\/]/).filter(Boolean).pop() || p;
    return { badge: t("badgeRepo"), badgeColor: "var(--accent)", title: name };
  };

  return (
    <footer
      class="glass-panel-subtle relative z-10 flex h-6 shrink-0 items-center justify-between gap-3 border-t px-3 text-[11px] text-[var(--text-muted)]"
      style={{ "border-color": "var(--divider)" }}
    >
      <div class="flex min-w-0 items-center gap-2.5">
        <Show when={activeRepoPath()}>
          <div
            class="flex min-w-0 items-center gap-2.5 select-none"
            onMouseDown={preventContextMenuSelection}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              window.getSelection()?.removeAllRanges();
              setBranchMenu({ x: e.clientX, y: e.clientY });
            }}
          >
            <span class="font-mono truncate max-w-[360px]" title={activeRepoPath()!}>
              {activeRepoPath()}
            </span>
            <Show when={repoStatus()?.branch}>
              <span class="flex items-center gap-1.5 shrink-0">
                <span class="font-medium text-[var(--text-secondary)]">
                  {repoStatus()?.branch}
                </span>
                <Show when={(repoStatus()?.behind ?? 0) > 0}>
                  <button
                    type="button"
                    class="rounded-full px-1.5 py-[0.5px] font-mono text-[10px] font-semibold cursor-pointer transition hover:brightness-110"
                    style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                    title={`${t("behindCommitsHint").replace(
                      "{count}",
                      String(repoStatus()?.behind ?? 0)
                    )} · ${t("compareRemoteClickHint")}`}
                    onClick={() => openCompareWithRemote()}
                  >
                    ↓{repoStatus()?.behind}
                  </button>
                </Show>
                <Show when={(repoStatus()?.ahead ?? 0) > 0}>
                  <button
                    type="button"
                    class="rounded-full px-1.5 py-[0.5px] font-mono text-[10px] font-semibold cursor-pointer transition hover:brightness-110"
                    style={{ background: "var(--success-soft)", color: "var(--success)" }}
                    title={`${t("aheadCommitsHint").replace(
                      "{count}",
                      String(repoStatus()?.ahead ?? 0)
                    )} · ${t("compareRemoteClickHint")}`}
                    onClick={() => openCompareWithRemote()}
                  >
                    ↑{repoStatus()?.ahead}
                  </button>
                </Show>
              </span>
            </Show>
          </div>
        </Show>
      </div>

      <div class="flex shrink-0 items-center gap-3">
        <Show when={busyTask()}>
          {(task) => (
            <div class="flex items-center gap-1.5 text-[var(--accent)]">
              <Loader2 size={11} class="animate-spin" />
              <span class="max-w-[220px] truncate">
                {task().label}: {task().lines[task().lines.length - 1] || "..."}
              </span>
              <button
                class="rounded hover:bg-black/10 p-0.5 cursor-pointer"
                onClick={() => void ipc.cancelJob(task().id)}
              >
                <X size={11} />
              </button>
            </div>
          )}
        </Show>
        <button
          type="button"
          class="flex items-center gap-1 rounded px-1.5 py-[1px] transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
          style={
            consoleOpen()
              ? { background: "var(--accent-soft)", color: "var(--accent)" }
              : undefined
          }
          title={t("gitConsoleHint")}
          onClick={toggleGitConsole}
        >
          <Terminal size={10.5} />
          <span>{t("gitConsole")}</span>
          <Show when={consoleUnreadErrors() > 0}>
            <span
              class="rounded-full px-1 text-[9.5px] font-bold"
              style={{ background: "var(--danger)", color: "#fff" }}
            >
              {consoleUnreadErrors()}
            </span>
          </Show>
        </button>
        <button
          type="button"
          class="flex items-center gap-1 rounded px-1.5 py-[1px] transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
          style={
            terminalOpen()
              ? { background: "var(--accent-soft)", color: "var(--accent)" }
              : undefined
          }
          title={t("terminalHint")}
          onClick={toggleTerminal}
        >
          <SquareTerminal size={10.5} />
          <span>{t("terminal")}</span>
        </button>
        <Show when={gitEnv()}>
          <span class="font-mono opacity-80">{gitEnv()?.version.replace("git version ", "git ")}</span>
        </Show>
      </div>

      <ContextMenu
        open={branchMenu() !== null}
        x={branchMenu()?.x ?? 0}
        y={branchMenu()?.y ?? 0}
        header={branchMenuHeader()}
        items={(() => {
          const hasUpstream = Boolean(repoStatus()?.upstream?.trim());
          const base = buildRepoSyncMenuItems({
            isActiveRepo: true,
            showRemoteActions: hasUpstream,
          });
          const remoteRef = resolveRemoteRefForLocal(repoStatus()?.branch, repoStatus()?.upstream);
          if (!remoteRef) return base;
          return [
            ...base,
            { kind: "separator" },
            {
              kind: "item",
              label: `${t("compareWithRemote")} (${remoteRef})`,
              icon: <GitCompareArrows size={13} style={{ color: "var(--accent)" }} />,
              onSelect: () => openCompareWithRemote(),
            },
          ];
        })()}
        onClose={() => setBranchMenu(null)}
      />
    </footer>
  );
}

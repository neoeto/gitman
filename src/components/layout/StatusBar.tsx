import { Show } from "solid-js";
import { Loader2, Sparkles, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { activeRepoPath, busyTask, gitEnv, prefs, repoStatus } from "@/stores/appStore";

export function StatusBar() {
  return (
    <footer
      class="glass-panel-subtle relative z-10 flex h-6 shrink-0 items-center justify-between gap-3 border-t px-3 text-[11px] text-[var(--text-muted)]"
      style={{ "border-color": "var(--divider)" }}
    >
      <div class="flex min-w-0 items-center gap-3">
        <Show when={activeRepoPath()}>
          <span class="font-mono truncate max-w-[360px]" title={activeRepoPath()!}>
            {activeRepoPath()}
          </span>
          <Show when={repoStatus()?.branch}>
            <span class="font-medium text-[var(--text-secondary)]">
              {repoStatus()?.branch}
            </span>
          </Show>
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
        <span class="flex items-center gap-1 capitalize">
          <Sparkles size={10} style={{ color: prefs().glassMode === "liquid" ? "var(--accent)" : undefined }} />
          {prefs().glassMode}
        </span>
        <Show when={gitEnv()}>
          <span class="font-mono opacity-80">{gitEnv()?.version.replace("git version ", "git ")}</span>
        </Show>
      </div>
    </footer>
  );
}

import { createEffect, For } from "solid-js";
import { GitBranch, RotateCcw, RefreshCw } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { formatRelativeTime } from "@/lib/langLoader";
import {
  activeRepoPath,
  activeView,
  handleError,
  loadReflog,
  notify,
  prefs,
  reflogEntries,
  refreshAllActiveRepo,
  t,
} from "@/stores/appStore";
import { promptDialog, resetDialog } from "@/stores/dialogStore";

export function ReflogView() {
  createEffect(() => {
    const repo = activeRepoPath();
    if (repo && activeView() === "reflog") {
      void loadReflog();
    }
  });

  return (
    <div class="glass-content flex h-full flex-col overflow-hidden rounded-xl p-4">
      <div class="mb-3 flex items-center justify-between">
        <div>
          <h2 class="text-[15px] font-semibold">{t("reflog")}</h2>
          <p class="text-[12px] text-[var(--text-muted)]">
            Recover lost commits, undone rebases, or accidental resets directly from HEAD reflog.
          </p>
        </div>
        <button class="glass-btn !py-1 !px-2.5 text-[12px]" onClick={() => void loadReflog()}>
          <RefreshCw size={12} />
          <span>{t("refresh")}</span>
        </button>
      </div>

      <div class="flex-1 overflow-y-auto space-y-1">
        <For each={reflogEntries()}>
          {(entry) => (
            <div class="group glass-card rounded-xl px-3 py-2 flex items-center justify-between gap-3 text-[12px]">
              <div class="flex min-w-0 flex-1 items-center gap-2.5">
                <span class="shrink-0 font-mono text-[10.5px] opacity-70">{entry.selector}</span>
                <span
                  class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase"
                  style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                >
                  {entry.action}
                </span>
                <span class="truncate font-medium">{entry.message}</span>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <span class="font-mono text-[11px] text-[var(--text-muted)]">{entry.shortOid}</span>
                <span class="hidden sm:inline text-[11px] text-[var(--text-muted)] w-20 text-right">
                  {formatRelativeTime(entry.time, prefs().lang)}
                </span>
                <button
                  class="glass-btn !py-0.5 !px-2 text-[10.5px]"
                  onClick={async () => {
                    const p = activeRepoPath();
                    if (!p) return;
                    const name = await promptDialog({
                      title: t("recoverBranchDialogTitle"),
                      description: t("recoverBranchDialogDesc"),
                      detail: `${entry.selector} (${entry.shortOid}) · ${entry.message}`,
                      label: t("newBranchNameLabel"),
                      placeholder: t("newBranchNamePlaceholder"),
                      defaultValue: `recover-${entry.shortOid}`,
                      confirmLabel: t("createBranch"),
                    });
                    if (!name?.trim()) return;
                    try {
                      await ipc.createBranch(p, name.trim(), entry.oid, true);
                      notify("success", `Recovered into ${name.trim()}`);
                      await refreshAllActiveRepo();
                    } catch (err) {
                      handleError(err);
                    }
                  }}
                >
                  <GitBranch size={10} />
                  <span>Branch</span>
                </button>
                <button
                  class="glass-btn glass-btn-danger !py-0.5 !px-2 text-[10.5px]"
                  onClick={async () => {
                    const p = activeRepoPath();
                    if (!p) return;
                    const mode = await resetDialog({
                      targetLabel: `${entry.selector} · ${entry.shortOid}`,
                      targetSummary: entry.message,
                      defaultMode: "hard",
                    });
                    if (!mode) return;
                    try {
                      await ipc.resetTo(p, entry.oid, mode);
                      notify("success", `Reset (${mode}) to ${entry.shortOid}`);
                      await refreshAllActiveRepo();
                    } catch (err) {
                      handleError(err);
                    }
                  }}
                >
                  <RotateCcw size={10} />
                  <span>{t("reset")}</span>
                </button>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

import { For, Show } from "solid-js";
import {
  AlertTriangle,
  ExternalLink,
  FolderInput,
  Layers,
  Lock,
  Plus,
  Trash2,
  Unlock,
  Wrench,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import type { WorktreeInfo } from "@/lib/types";
import {
  activeRepoPath,
  attachSheen,
  handleError,
  notify,
  openPathAsTab,
  refreshWorktrees,
  setAddWtModalOpen,
  t,
  worktrees,
} from "@/stores/appStore";
import { confirmDialog, promptDialog } from "@/stores/dialogStore";

export function WorktreeView() {
  const handlePrune = async () => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const msg = await ipc.pruneWorktrees(p);
      notify("success", msg || t("wtPruned"));
      await refreshWorktrees(p);
    } catch (err) {
      handleError(err);
    }
  };

  const handleRepair = async () => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const msg = await ipc.repairWorktrees(p, []);
      notify("success", msg || t("wtRepaired"));
      await refreshWorktrees(p);
    } catch (err) {
      handleError(err);
    }
  };

  const handleToggleLock = async (wt: WorktreeInfo) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      if (wt.locked) {
        await ipc.unlockWorktree(p, wt.path);
        notify("success", t("wtUnlocked"));
      } else {
        const reason = await promptDialog({
          title: t("lockWorktreeTitle"),
          description: t("lockWorktreeDesc"),
          detail: wt.path,
          label: t("lockWorktreeReasonLabel"),
          placeholder: t("lockWorktreeReasonPlaceholder"),
          allowEmpty: true,
          confirmLabel: t("lock"),
        });
        if (reason === null) return;
        await ipc.lockWorktree(p, wt.path, reason || null);
        notify("success", t("wtLocked"));
      }
      await refreshWorktrees(p);
    } catch (err) {
      handleError(err);
    }
  };

  const handleMove = async (wt: WorktreeInfo) => {
    const p = activeRepoPath();
    if (!p) return;
    const dest = await open({ directory: true, multiple: false });
    if (typeof dest !== "string") return;
    const base = wt.path.split(/[\\/]/).filter(Boolean).pop() || "worktree";
    try {
      await ipc.moveWorktree(p, wt.path, `${dest}/${base}`);
      notify("success", t("wtMoved"));
      await refreshWorktrees(p);
    } catch (err) {
      handleError(err);
    }
  };

  const handleRemove = async (wt: WorktreeInfo) => {
    const p = activeRepoPath();
    if (!p) return;
    const force = wt.dirtyCount > 0 || !wt.exists;
    const ok = await confirmDialog({
      title: t("removeWorktreeTitle"),
      description: t("removeWorktreeDesc"),
      detail: wt.path,
      warning: force ? t("removeWorktreeForceWarning") : undefined,
      confirmLabel: force ? t("removeWorktreeForceConfirm") : t("remove"),
      danger: true,
    });
    if (!ok) return;
    try {
      await ipc.removeWorktree(p, wt.path, force);
      notify("success", t("wtRemoved"));
      await refreshWorktrees(p);
    } catch (err) {
      handleError(err);
    }
  };

  return (
    <div class="glass-content flex h-full flex-col overflow-hidden rounded-xl p-4">
      <div class="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 class="flex items-center gap-2 text-[15px] font-semibold">
            <Layers size={16} style={{ color: "var(--purple)" }} />
            {t("worktrees")} ({worktrees().length})
          </h2>
          <p class="text-[12px] text-[var(--text-muted)]">
            {t("wtSubtitle")}
          </p>
        </div>

        <div class="flex items-center gap-2">
          <button class="glass-btn !py-1.5 text-[12px]" onClick={() => void handlePrune()}>
            <Trash2 size={13} />
            <span>{t("pruneWorktrees")}</span>
          </button>
          <button class="glass-btn !py-1.5 text-[12px]" onClick={() => void handleRepair()}>
            <Wrench size={13} />
            <span>{t("repairWorktrees")}</span>
          </button>
          <button
            class="glass-btn glass-btn-primary !py-1.5 text-[12px]"
            onClick={() => setAddWtModalOpen(true)}
            ref={attachSheen}
          >
            <Plus size={13} />
            <span>{t("addWorktree")}</span>
          </button>
        </div>
      </div>

      <div class="grid flex-1 grid-cols-1 gap-3 overflow-y-auto md:grid-cols-2 content-start">
        <For each={worktrees()}>
          {(wt) => {
            const label = wt.path.split(/[\\/]/).filter(Boolean).pop() || wt.path;
            return (
              <div class="glass-card rounded-xl p-3.5 flex flex-col gap-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="font-semibold text-[13.5px] truncate">{label}</span>
                      <Show when={wt.isMain}>
                        <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                          {t("wtBadgeMain")}
                        </span>
                      </Show>
                      <Show when={wt.locked}>
                        <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold flex items-center gap-1" style={{ background: "var(--warning-soft)", color: "var(--warning)" }}>
                          <Lock size={10} /> {t("wtBadgeLocked")}
                        </span>
                      </Show>
                      <Show when={wt.prunable || !wt.exists}>
                        <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold flex items-center gap-1" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
                          <AlertTriangle size={10} /> {t("wtBadgePrunable")}
                        </span>
                      </Show>
                    </div>
                    <div class="mt-0.5 font-mono text-[11px] text-[var(--text-muted)] truncate select-text" title={wt.path}>
                      {wt.path}
                    </div>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2 text-[11.5px]">
                  <span class="rounded-md px-2 py-0.5 font-mono" style={{ background: "var(--purple-soft)", color: "var(--purple)" }}>
                    {wt.branch || (wt.detached ? t("wtDetached") : t("wtBare"))}
                  </span>
                  <span class="font-mono text-[var(--text-muted)]">{wt.headOid.slice(0, 8)}</span>
                  <Show when={wt.dirtyCount > 0}>
                    <span class="rounded-md px-1.5 py-0.5 text-[10.5px]" style={{ background: "var(--warning-soft)", color: "var(--warning)" }}>
                      {t("wtDirtyCount", { count: wt.dirtyCount })}
                    </span>
                  </Show>
                  <Show when={wt.conflictCount > 0}>
                    <span class="rounded-md px-1.5 py-0.5 text-[10.5px]" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
                      {t("wtConflictCount", { count: wt.conflictCount })}
                    </span>
                  </Show>
                </div>

                <Show when={wt.lockReason}>
                  <div class="text-[11px] italic text-[var(--text-muted)]">{t("wtLockReason", { reason: wt.lockReason! })}</div>
                </Show>

                <div class="mt-1 flex items-center gap-1.5 pt-2 border-t" style={{ "border-color": "var(--divider)" }}>
                  <button
                    class="glass-btn glass-btn-primary !py-1 !px-2.5 text-[11.5px]"
                    disabled={!wt.exists}
                    onClick={() => void openPathAsTab(wt.path, !wt.isMain)}
                  >
                    <ExternalLink size={11} />
                    <span>{t("switchTo")}</span>
                  </button>
                  <Show when={!wt.isMain}>
                    <button class="glass-btn !py-1 !px-2 text-[11.5px]" onClick={() => void handleToggleLock(wt)}>
                      {wt.locked ? <Unlock size={11} /> : <Lock size={11} />}
                      <span>{wt.locked ? t("unlock") : t("lock")}</span>
                    </button>
                    <button class="glass-btn !py-1 !px-2 text-[11.5px]" onClick={() => void handleMove(wt)} title={t("move")}>
                      <FolderInput size={11} />
                    </button>
                    <button class="glass-btn glass-btn-danger !py-1 !px-2 text-[11.5px] ml-auto" onClick={() => void handleRemove(wt)}>
                      <Trash2 size={11} />
                      <span>{t("remove")}</span>
                    </button>
                  </Show>
                </div>
              </div>
            );
          }}
        </For>
      </div>
    </div>
  );
}

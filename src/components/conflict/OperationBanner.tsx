import { Show } from "solid-js";
import { AlertTriangle, Play, SkipForward, XCircle } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import {
  activeRepoPath,
  handleError,
  notify,
  opState,
  refreshAllActiveRepo,
  repoStatus,
  setActiveView,
  t,
} from "@/stores/appStore";

export function OperationBanner() {
  const runAction = async (action: "continue" | "skip" | "abort") => {
    const p = activeRepoPath();
    const kind = opState().kind;
    if (!p || kind === "none" || kind === "bisect") return;
    try {
      const msg = await ipc.runOperationAction(p, kind, action);
      notify("info", msg || `${kind} ${action} done`);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  return (
    <Show when={opState().kind !== "none" || (repoStatus()?.conflicted.length ?? 0) > 0}>
      <div
        class="glass-panel banner-enter inline-flex items-center gap-2 rounded-full p-1 pl-3 text-[12px]"
        style={{
          background: "var(--warning-soft)",
          "border-color": "rgba(217, 119, 6, 0.38)",
        }}
      >
        <div class="flex items-center gap-1.5 min-w-0">
          <AlertTriangle size={13} style={{ color: "var(--warning)" }} class="shrink-0" />
          <span class="font-semibold uppercase tracking-wide text-[11.5px]" style={{ color: "var(--warning)" }}>
            {opState().kind !== "none" ? opState().kind : "CONFLICT"}
          </span>
          <Show when={opState().step && opState().totalSteps}>
            <span class="font-mono text-[11px] opacity-80">
              {opState().step}/{opState().totalSteps}
            </span>
          </Show>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <Show when={(repoStatus()?.conflicted.length ?? 0) > 0}>
            <button
              class="glass-btn glass-btn-primary !rounded-full !py-1 !px-2.5 text-[11.5px]"
              onClick={() => setActiveView("conflict")}
            >
              {t("resolveConflicts")}
            </button>
          </Show>
          <Show when={opState().kind !== "none" && opState().kind !== "bisect"}>
            <button
              class="glass-btn !rounded-full !py-1 !px-2.5 text-[11.5px]"
              onClick={() => void runAction("continue")}
            >
              <Play size={11} />
              <span>{t("continueOp")}</span>
            </button>
            <Show when={opState().kind === "rebase" || opState().kind === "cherry-pick"}>
              <button
                class="glass-btn !rounded-full !py-1 !px-2.5 text-[11.5px]"
                onClick={() => void runAction("skip")}
              >
                <SkipForward size={11} />
                <span>{t("skipOp")}</span>
              </button>
            </Show>
            <button
              class="glass-btn glass-btn-danger !rounded-full !py-1 !px-2.5 text-[11.5px]"
              onClick={() => void runAction("abort")}
            >
              <XCircle size={11} />
              <span>{t("abortOp")}</span>
            </button>
          </Show>
        </div>
      </div>
    </Show>
  );
}

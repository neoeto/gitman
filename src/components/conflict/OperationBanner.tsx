import { createSignal, Show } from "solid-js";
import {
  AlertTriangle,
  Bug,
  Check,
  Play,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
  XCircle,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import {
  activeRepoPath,
  bisectState,
  handleError,
  notify,
  opState,
  refreshAllActiveRepo,
  repoStatus,
  setActiveView,
  setBisectState,
  t,
} from "@/stores/appStore";

export function OperationBanner() {
  const [bisectBusy, setBisectBusy] = createSignal(false);

  const opKindLabel = (kind: string) => {
    switch (kind) {
      case "merge":
        return t("opKindMerge");
      case "rebase":
        return t("opKindRebase");
      case "cherry-pick":
        return t("opKindCherryPick");
      case "revert":
        return t("opKindRevert");
      case "bisect":
        return t("opKindBisect");
      default:
        return t("conflictLabel");
    }
  };

  const opActionLabel = (action: "continue" | "skip" | "abort") => {
    switch (action) {
      case "continue":
        return t("opActionContinue");
      case "skip":
        return t("opActionSkip");
      case "abort":
        return t("opActionAbort");
    }
  };

  const runAction = async (action: "continue" | "skip" | "abort") => {
    const p = activeRepoPath();
    const kind = opState().kind;
    if (!p || kind === "none" || kind === "bisect") return;
    try {
      const msg = await ipc.runOperationAction(p, kind, action);
      notify(
        "info",
        msg ||
          t("opActionDoneToast", {
            kind: opKindLabel(kind),
            action: opActionLabel(action),
          })
      );
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const runBisect = async (action: "good" | "bad" | "skip" | "reset") => {
    const p = activeRepoPath();
    if (!p || bisectBusy()) return;
    setBisectBusy(true);
    try {
      const res = await ipc.bisectAction(p, action, null);
      setBisectState(res.state);
      if (action === "reset") {
        notify("success", t("bisectEnded"));
      } else if (res.state.culpritOid) {
        notify(
          "success",
          `${t("bisectCulpritFound")}: ${res.state.culpritOid.slice(0, 7)} ${
            res.state.culpritSummary ?? ""
          }`.trim()
        );
      } else if (res.output) {
        notify("info", res.output.split("\n")[0]);
      }
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setBisectBusy(false);
    }
  };

  const isBisect = () => opState().kind === "bisect" || bisectState().active;

  return (
    <Show when={opState().kind !== "none" || bisectState().active || (repoStatus()?.conflicted.length ?? 0) > 0}>
      <Show
        when={isBisect()}
        fallback={
          <div
            class="glass-panel banner-enter inline-flex items-center gap-2 rounded-full p-1 pl-3 text-[12px]"
            style={{
              background: "var(--warning-soft)",
              "border-color": "rgba(217, 119, 6, 0.38)",
            }}
          >
            <div class="flex items-center gap-1.5 min-w-0">
              <AlertTriangle size={13} style={{ color: "var(--warning)" }} class="shrink-0" />
              <span
                class="font-semibold uppercase tracking-wide text-[11.5px]"
                style={{ color: "var(--warning)" }}
              >
                {opState().kind !== "none" ? opKindLabel(opState().kind) : t("conflictLabel")}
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
              <Show when={opState().kind !== "none"}>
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
        }
      >
        {/* Interactive Bisect Guided Banner */}
        <div
          class="glass-panel banner-enter inline-flex flex-wrap items-center gap-2 rounded-full p-1 pl-3 text-[11.5px]"
          style={{
            background: bisectState().culpritOid ? "var(--danger-soft)" : "var(--purple-soft)",
            "border-color": bisectState().culpritOid ? "var(--danger)" : "var(--purple)",
          }}
        >
          <div class="flex min-w-0 items-center gap-1.5">
            <Bug
              size={13}
              class="shrink-0"
              style={{ color: bisectState().culpritOid ? "var(--danger)" : "var(--purple)" }}
            />
            <span
              class="font-semibold uppercase tracking-wide text-[11px]"
              style={{ color: bisectState().culpritOid ? "var(--danger)" : "var(--purple)" }}
            >
              {t("badgeBisect")}
            </span>

            <Show
              when={bisectState().culpritOid}
              fallback={
                <>
                  <Show when={bisectState().currentShortOid}>
                    <span class="font-mono font-semibold text-[var(--text-primary)]">
                      {bisectState().currentShortOid}
                    </span>
                  </Show>
                  <Show
                    when={
                      bisectState().remainingCommits !== null &&
                      bisectState().remainingSteps !== null
                    }
                    fallback={
                      <span class="hidden md:inline text-[11px] text-[var(--text-secondary)]">
                        {t("bisectNeedBounds")}
                      </span>
                    }
                  >
                    <span class="hidden md:inline text-[11px] text-[var(--text-secondary)]">
                      {t("bisectRemaining")
                        .replace("{steps}", String(bisectState().remainingSteps ?? 0))
                        .replace("{commits}", String(bisectState().remainingCommits ?? 0))}
                    </span>
                  </Show>
                </>
              }
            >
              {(culprit) => (
                <span class="flex items-center gap-1.5 font-medium text-[var(--danger)]">
                  <Check size={12} />
                  <span>{t("bisectCulpritFound")}:</span>
                  <span class="font-mono font-bold">{culprit().slice(0, 7)}</span>
                  <Show when={bisectState().culpritSummary}>
                    <span class="hidden lg:inline max-w-[180px] truncate opacity-85">
                      {bisectState().culpritSummary}
                    </span>
                  </Show>
                </span>
              )}
            </Show>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <Show when={!bisectState().culpritOid}>
              <button
                type="button"
                class="glass-btn !rounded-full !py-0.5 !px-2 text-[11px]"
                style={{ color: "var(--success)" }}
                disabled={bisectBusy()}
                onClick={() => void runBisect("good")}
              >
                <ThumbsUp size={10.5} />
                <span>{t("bisectGoodBtn")}</span>
              </button>
              <button
                type="button"
                class="glass-btn !rounded-full !py-0.5 !px-2 text-[11px]"
                style={{ color: "var(--danger)" }}
                disabled={bisectBusy()}
                onClick={() => void runBisect("bad")}
              >
                <ThumbsDown size={10.5} />
                <span>{t("bisectBadBtn")}</span>
              </button>
              <button
                type="button"
                class="glass-btn !rounded-full !py-0.5 !px-2 text-[11px]"
                disabled={bisectBusy()}
                onClick={() => void runBisect("skip")}
              >
                <SkipForward size={10.5} />
                <span>{t("bisectSkipBtn")}</span>
              </button>
            </Show>
            <button
              type="button"
              class="glass-btn glass-btn-danger !rounded-full !py-0.5 !px-2 text-[11px]"
              disabled={bisectBusy()}
              onClick={() => void runBisect("reset")}
            >
              <XCircle size={10.5} />
              <span>{t("bisectResetBtn")}</span>
            </button>
          </div>
        </div>
      </Show>
    </Show>
  );
}

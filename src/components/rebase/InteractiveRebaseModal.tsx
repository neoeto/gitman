import { createEffect, createSignal, For, Show } from "solid-js";
import { ArrowDown, ArrowUp, Layers, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import type { RebaseStep } from "@/lib/types";
import {
  activeRepoPath,
  handleError,
  notify,
  rebaseModalOnto,
  refreshAllActiveRepo,
  setRebaseModalOnto,
  t,
} from "@/stores/appStore";

const ACTIONS: RebaseStep["action"][] = ["pick", "reword", "edit", "squash", "fixup", "drop"];

export function InteractiveRebaseModal() {
  const [steps, setSteps] = createSignal<RebaseStep[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [running, setRunning] = createSignal(false);

  createEffect(async () => {
    const onto = rebaseModalOnto();
    const p = activeRepoPath();
    if (!onto || !p) return;
    setLoading(true);
    try {
      const list = await ipc.getRebaseCommits(p, onto);
      setSteps(list);
    } catch (err) {
      handleError(err);
      setRebaseModalOnto(null);
    } finally {
      setLoading(false);
    }
  });

  const move = (idx: number, delta: number) => {
    const target = idx + delta;
    const list = [...steps()];
    if (target < 0 || target >= list.length) return;
    const [item] = list.splice(idx, 1);
    list.splice(target, 0, item);
    setSteps(list);
  };

  const setAction = (idx: number, action: RebaseStep["action"]) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, action } : s)));
  };

  const setMsg = (idx: number, newMessage: string) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, newMessage } : s)));
  };

  const validationError = () => {
    const first = steps().find((s) => s.action !== "drop");
    if (first && (first.action === "squash" || first.action === "fixup")) {
      return "First kept commit cannot be squash or fixup.";
    }
    return null;
  };

  const execute = async () => {
    const p = activeRepoPath();
    const onto = rebaseModalOnto();
    if (!p || !onto || validationError()) return;
    setRunning(true);
    try {
      const msg = await ipc.executeInteractiveRebase(p, onto, steps());
      notify("info", msg || "Interactive rebase completed");
      setRebaseModalOnto(null);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Show when={rebaseModalOnto()}>
      <div class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4">
        <div class="modal-card glass-float flex max-h-[82vh] w-full max-w-2xl flex-col rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between">
            <div class="flex items-center gap-2">
              <Layers size={16} style={{ color: "var(--purple)" }} />
              <h3 class="text-[14.5px] font-semibold">
                {t("interactiveRebase")} onto{" "}
                <span class="font-mono text-[var(--accent)]">{rebaseModalOnto()?.slice(0, 12)}</span>
              </h3>
            </div>
            <button class="glass-btn !p-1" onClick={() => setRebaseModalOnto(null)}>
              <X size={14} />
            </button>
          </div>

          <Show when={loading()}>
            <div class="py-10 text-center text-[var(--text-muted)]">Loading commits...</div>
          </Show>

          <Show when={!loading()}>
            <div class="flex-1 overflow-y-auto space-y-1.5 pr-1">
              <Show when={steps().length === 0}>
                <div class="py-8 text-center text-[var(--text-muted)]">
                  No commits between target ref and HEAD.
                </div>
              </Show>
              <For each={steps()}>
                {(step, idx) => (
                  <div
                    class="glass-card rounded-xl p-2 flex flex-col gap-1.5 text-[12px]"
                    style={{ opacity: step.action === "drop" ? 0.5 : 1 }}
                  >
                    <div class="flex items-center gap-2">
                      <select
                        class="glass-input !py-0.5 !px-2 text-[11.5px] font-semibold"
                        value={step.action}
                        onChange={(e) => setAction(idx(), e.currentTarget.value as RebaseStep["action"])}
                      >
                        <For each={ACTIONS}>{(a) => <option value={a}>{a}</option>}</For>
                      </select>
                      <span class="font-mono text-[11px] text-[var(--text-muted)]">{step.shortOid}</span>
                      <span class="truncate flex-1 font-medium">{step.summary}</span>
                      <button class="glass-btn !p-1" disabled={idx() === 0} onClick={() => move(idx(), -1)}>
                        <ArrowUp size={12} />
                      </button>
                      <button class="glass-btn !p-1" disabled={idx() === steps().length - 1} onClick={() => move(idx(), 1)}>
                        <ArrowDown size={12} />
                      </button>
                    </div>
                    <Show when={step.action === "reword"}>
                      <input
                        class="glass-input w-full !py-1 text-[11.5px]"
                        placeholder="New commit message..."
                        autocomplete="off"
                        autocapitalize="off"
                        spellcheck={false}
                        autocorrect="off"
                        value={step.newMessage ?? step.summary}
                        onInput={(e) => setMsg(idx(), e.currentTarget.value)}
                      />
                    </Show>
                  </div>
                )}
              </For>
            </div>

            <Show when={validationError()}>
              <div class="mt-2 rounded-lg px-3 py-1.5 text-[11.5px]" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
                {validationError()}
              </div>
            </Show>

            <div class="mt-3 flex justify-end gap-2 border-t pt-3" style={{ "border-color": "var(--divider)" }}>
              <button class="glass-btn" onClick={() => setRebaseModalOnto(null)}>
                {t("cancel")}
              </button>
              <button
                class="glass-btn glass-btn-primary"
                disabled={running() || steps().length === 0 || !!validationError()}
                onClick={() => void execute()}
              >
                {running() ? "Rebasing..." : "Start Rebase"}
              </button>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  );
}

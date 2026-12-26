import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { ArrowDown, ArrowUp, GripVertical, Layers, RotateCcw, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import type { RebaseStep } from "@/lib/types";
import { GlassSelect, type GlassSelectOption } from "@/components/common/GlassSelect";
import {
  activeRepoPath,
  handleError,
  notify,
  rebaseModalOnto,
  refreshAllActiveRepo,
  setRebaseModalOnto,
  t,
} from "@/stores/appStore";

const ACTION_OPTIONS: GlassSelectOption<RebaseStep["action"]>[] = [
  { value: "pick", label: "pick" },
  { value: "reword", label: "reword", color: "var(--accent)" },
  { value: "edit", label: "edit", color: "var(--warning)" },
  { value: "squash", label: "squash", color: "var(--purple)" },
  { value: "fixup", label: "fixup", color: "var(--purple)" },
  { value: "drop", label: "drop", color: "var(--danger)" },
];

export function InteractiveRebaseModal() {
  const [initialSteps, setInitialSteps] = createSignal<RebaseStep[]>([]);
  const [steps, setSteps] = createSignal<RebaseStep[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [running, setRunning] = createSignal(false);

  // Pointer-based drag-and-drop reorder state (smooth & reliable in macOS WKWebView)
  const [dragIdx, setDragIdx] = createSignal<number | null>(null);
  const [dropIdx, setDropIdx] = createSignal<number | null>(null);
  let rowEls: (HTMLDivElement | undefined)[] = [];
  let msgTextareaEls: Record<string, HTMLTextAreaElement | undefined> = {};

  createEffect(() => {
    const onto = rebaseModalOnto();
    const p = activeRepoPath();
    if (!onto || !p) {
      setDragIdx(null);
      setDropIdx(null);
      msgTextareaEls = {};
      return;
    }

    setLoading(true);
    void (async () => {
      try {
        const list = await ipc.getRebaseCommits(p, onto);
        setInitialSteps(list.map((s) => ({ ...s })));
        setSteps(list);
      } catch (err) {
        handleError(err);
        setRebaseModalOnto(null);
      } finally {
        setLoading(false);
      }
    })();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !running()) {
        if (document.querySelector(".glass-select-menu")) return;
        e.preventDefault();
        e.stopPropagation();
        setRebaseModalOnto(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  const move = (from: number, to: number) => {
    const list = [...steps()];
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    setSteps(list);
  };

  const startDrag = (idx: number, e: PointerEvent) => {
    if (running() || steps().length < 2) return;
    e.preventDefault();
    setDragIdx(idx);
    setDropIdx(idx);

    const onMove = (ev: PointerEvent) => {
      const y = ev.clientY;
      let target = idx;
      for (let i = 0; i < steps().length; i++) {
        const el = rowEls[i];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        if (y < mid) {
          target = i;
          break;
        }
        target = i;
      }
      setDropIdx(target);
    };

    const onUp = () => {
      const from = dragIdx();
      const to = dropIdx();
      setDragIdx(null);
      setDropIdx(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (from !== null && to !== null && from !== to) {
        move(from, to);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const setAction = (idx: number, action: RebaseStep["action"]) => {
    const targetOid = steps()[idx]?.oid;
    setSteps((prev) =>
      prev.map((s, i) => {
        if (i !== idx) return s;
        if (action === "reword" && (s.newMessage === null || s.newMessage === undefined)) {
          return { ...s, action, newMessage: s.fullMessage ?? s.summary };
        }
        return { ...s, action };
      })
    );
    if (targetOid && (action === "reword" || action === "squash")) {
      requestAnimationFrame(() => {
        const el = msgTextareaEls[targetOid];
        if (!el) return;
        el.focus();
        if (action === "reword") {
          el.select();
        }
      });
    }
  };

  const setMsg = (idx: number, newMessage: string) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, newMessage } : s)));
  };

  const resetPlan = () => {
    setSteps(initialSteps().map((s) => ({ ...s })));
  };

  const summaryCounts = createMemo(() => {
    const list = steps();
    let reword = 0;
    let squash = 0;
    let edit = 0;
    let drop = 0;
    for (const s of list) {
      if (s.action === "reword") reword++;
      else if (s.action === "squash" || s.action === "fixup") squash++;
      else if (s.action === "edit") edit++;
      else if (s.action === "drop") drop++;
    }
    return { total: list.length, reword, squash, edit, drop };
  });

  const validationError = () => {
    const list = steps();
    if (list.length === 0) return null;
    const firstKept = list.find((s) => s.action !== "drop");
    if (!firstKept) {
      return t("rebaseAllDroppedInvalid");
    }
    if (firstKept.action === "squash" || firstKept.action === "fixup") {
      return t("rebaseFirstKeptInvalid");
    }
    return null;
  };

  const actionStyle = (action: RebaseStep["action"]) => {
    switch (action) {
      case "reword":
        return { background: "var(--accent-soft)", color: "var(--accent)" };
      case "edit":
        return { background: "var(--warning-soft)", color: "var(--warning)" };
      case "squash":
      case "fixup":
        return { background: "var(--purple-soft)", color: "var(--purple)" };
      case "drop":
        return { background: "var(--danger-soft)", color: "var(--danger)" };
      default:
        return undefined;
    }
  };

  const execute = async () => {
    const p = activeRepoPath();
    const onto = rebaseModalOnto();
    if (!p || !onto || validationError()) return;
    setRunning(true);
    try {
      const msg = await ipc.executeInteractiveRebase(p, onto, steps());
      notify("info", msg || t("rebaseCompleted"));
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
      <Portal>
        <div
          class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !running()) setRebaseModalOnto(null);
          }}
        >
          <div class="modal-card glass-float glass-refract-rim flex max-h-[84vh] w-full max-w-2xl flex-col rounded-2xl p-4">
            {/* Header */}
            <div class="mb-2 flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2">
                <Layers size={16} class="shrink-0" style={{ color: "var(--purple)" }} />
                <h3 class="truncate text-[14.5px] font-semibold">
                  {t("interactiveRebaseOnto")}{" "}
                  <span class="font-mono text-[var(--accent)]">
                    {rebaseModalOnto()?.slice(0, 12)}
                  </span>
                </h3>
              </div>
              <button
                type="button"
                class="glass-btn !p-1 shrink-0"
                disabled={running()}
                onClick={() => setRebaseModalOnto(null)}
              >
                <X size={14} />
              </button>
            </div>

            <Show when={loading()}>
              <div class="py-10 text-center text-[12px] text-[var(--text-muted)]">
                {t("rebaseLoadingCommits")}
              </div>
            </Show>

            <Show when={!loading()}>
              {/* Plan Summary & Reset Strip */}
              <Show when={steps().length > 0}>
                <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-[var(--text-muted)]">
                      {t("rebaseCommitsTotal").replace("{count}", String(summaryCounts().total))}
                    </span>
                    <Show when={summaryCounts().reword > 0}>
                      <span
                        class="rounded-full px-2 py-0.5 font-semibold"
                        style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                      >
                        {t("rebaseCountReword", { count: summaryCounts().reword })}
                      </span>
                    </Show>
                    <Show when={summaryCounts().squash > 0}>
                      <span
                        class="rounded-full px-2 py-0.5 font-semibold"
                        style={{ background: "var(--purple-soft)", color: "var(--purple)" }}
                      >
                        {t("rebaseCountSquash", { count: summaryCounts().squash })}
                      </span>
                    </Show>
                    <Show when={summaryCounts().edit > 0}>
                      <span
                        class="rounded-full px-2 py-0.5 font-semibold"
                        style={{ background: "var(--warning-soft)", color: "var(--warning)" }}
                      >
                        {t("rebaseCountEdit", { count: summaryCounts().edit })}
                      </span>
                    </Show>
                    <Show when={summaryCounts().drop > 0}>
                      <span
                        class="rounded-full px-2 py-0.5 font-semibold"
                        style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
                      >
                        {t("rebaseCountDrop", { count: summaryCounts().drop })}
                      </span>
                    </Show>
                  </div>
                  <button
                    type="button"
                    class="glass-btn !py-0.5 !px-2 text-[11px]"
                    disabled={running()}
                    onClick={resetPlan}
                  >
                    <RotateCcw size={11} />
                    <span>{t("rebaseResetPlan")}</span>
                  </button>
                </div>
              </Show>

              <div class="flex-1 overflow-y-auto space-y-1.5 pr-1">
                <Show when={steps().length === 0}>
                  <div class="py-8 text-center text-[12px] text-[var(--text-muted)]">
                    {t("rebaseNoCommits")}
                  </div>
                </Show>
                <For each={steps()}>
                  {(step, idx) => {
                    const isDragging = () => dragIdx() === idx();
                    const isDropTarget = () =>
                      dragIdx() !== null && dropIdx() === idx() && dragIdx() !== idx();
                    const isFolded = () => step.action === "squash" || step.action === "fixup";
                    return (
                      <div
                        ref={(el) => {
                          rowEls[idx()] = el;
                        }}
                        class={`glass-card rounded-xl p-2 flex flex-col gap-1.5 text-[12px] transition-all ${
                          isFolded() ? "ml-4" : ""
                        }`}
                        style={{
                          opacity: isDragging() ? 0.5 : step.action === "drop" ? 0.55 : 1,
                          "border-color": isDropTarget()
                            ? "var(--accent)"
                            : step.action === "reword"
                            ? "var(--accent)"
                            : undefined,
                          "box-shadow": isDropTarget()
                            ? "0 0 0 1.5px var(--accent)"
                            : undefined,
                        }}
                      >
                        <div class="flex items-center gap-1.5">
                          <button
                            type="button"
                            class="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing touch-none"
                            title={t("rebaseDragHint")}
                            onPointerDown={(e) => startDrag(idx(), e)}
                          >
                            <GripVertical size={13} />
                          </button>
                          <GlassSelect
                            size="xs"
                            class="shrink-0 w-[86px] font-semibold"
                            minMenuWidth={112}
                            style={actionStyle(step.action)}
                            disabled={running()}
                            value={step.action}
                            options={ACTION_OPTIONS}
                            onChange={(val) => setAction(idx(), val)}
                          />
                          <span class="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                            {step.shortOid}
                          </span>
                          <span
                            class={`truncate flex-1 font-medium ${
                              step.action === "drop" ? "line-through opacity-70" : ""
                            }`}
                            title={step.summary}
                          >
                            {step.summary}
                          </span>
                          <button
                            type="button"
                            class="glass-btn !p-1 shrink-0"
                            disabled={running() || idx() === 0}
                            onClick={() => move(idx(), idx() - 1)}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            class="glass-btn !p-1 shrink-0"
                            disabled={running() || idx() === steps().length - 1}
                            onClick={() => move(idx(), idx() + 1)}
                          >
                            <ArrowDown size={12} />
                          </button>
                        </div>

                        <Show when={step.action === "reword"}>
                          <textarea
                            ref={(el) => {
                              msgTextareaEls[step.oid] = el;
                            }}
                            class="glass-input w-full resize-y !py-1.5 text-[11.5px] leading-relaxed font-mono"
                            rows={3}
                            disabled={running()}
                            placeholder={t("rebaseRewordPlaceholder")}
                            autocomplete="off"
                            autocapitalize="off"
                            spellcheck={false}
                            autocorrect="off"
                            value={step.newMessage ?? step.fullMessage ?? step.summary}
                            onInput={(e) => setMsg(idx(), e.currentTarget.value)}
                          />
                        </Show>

                        <Show when={step.action === "squash"}>
                          <textarea
                            ref={(el) => {
                              msgTextareaEls[step.oid] = el;
                            }}
                            class="glass-input w-full resize-y !py-1.5 text-[11.5px] leading-relaxed"
                            rows={2}
                            disabled={running()}
                            placeholder={t("rebaseSquashMsgPlaceholder")}
                            autocomplete="off"
                            autocapitalize="off"
                            spellcheck={false}
                            autocorrect="off"
                            value={step.newMessage ?? ""}
                            onInput={(e) => setMsg(idx(), e.currentTarget.value)}
                          />
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>

              <Show when={validationError()}>
                <div
                  class="mt-2 rounded-lg px-3 py-1.5 text-[11.5px]"
                  style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
                >
                  {validationError()}
                </div>
              </Show>

              <div
                class="mt-3 flex items-center justify-between gap-2 border-t pt-3"
                style={{ "border-color": "var(--divider)" }}
              >
                <span class="hidden sm:inline text-[10.5px] text-[var(--text-muted)]">
                  {t("rebaseDragHint")}
                </span>
                <div class="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    class="glass-btn"
                    disabled={running()}
                    onClick={() => setRebaseModalOnto(null)}
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    class="glass-btn glass-btn-primary"
                    disabled={running() || steps().length === 0 || !!validationError()}
                    onClick={() => void execute()}
                  >
                    {running() ? t("rebaseRunning") : t("rebaseStartAction")}
                  </button>
                </div>
              </div>
            </Show>
          </div>
        </div>
      </Portal>
    </Show>
  );
}

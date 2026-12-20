import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { AlertTriangle, HelpCircle, Pencil, RotateCcw, X } from "lucide-solid";
import {
  activeDialog,
  cancelActiveDialog,
  setActiveDialog,
  type ResetMode,
} from "@/stores/dialogStore";
import { t } from "@/stores/appStore";

export function DialogHost() {
  let promptInputRef: HTMLInputElement | undefined;
  const [inputVal, setInputVal] = createSignal("");
  const [resetMode, setResetMode] = createSignal<ResetMode>("mixed");

  createEffect(() => {
    const dlg = activeDialog();
    if (!dlg) return;

    if (dlg.kind === "prompt") {
      setInputVal(dlg.options.defaultValue ?? "");
      requestAnimationFrame(() => {
        promptInputRef?.focus();
        promptInputRef?.select();
      });
    } else if (dlg.kind === "reset") {
      setResetMode(dlg.options.defaultMode ?? "mixed");
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelActiveDialog();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  const resolveConfirm = (accepted: boolean) => {
    const dlg = activeDialog();
    if (!dlg || dlg.kind !== "confirm") return;
    setActiveDialog(null);
    dlg.resolve(accepted);
  };

  const submitPrompt = () => {
    const dlg = activeDialog();
    if (!dlg || dlg.kind !== "prompt") return;
    const trimmed = inputVal().trim();
    if (!dlg.options.allowEmpty && !trimmed) return;
    setActiveDialog(null);
    dlg.resolve(trimmed);
  };

  const submitReset = () => {
    const dlg = activeDialog();
    if (!dlg || dlg.kind !== "reset") return;
    const mode = resetMode();
    setActiveDialog(null);
    dlg.resolve(mode);
  };

  const resetChoices = () =>
    [
      {
        mode: "soft" as const,
        title: t("resetModeSoftTitle"),
        flag: "--soft",
        desc: t("resetModeSoftDesc"),
        badge: t("resetModeSafe"),
        tone: "success" as const,
      },
      {
        mode: "mixed" as const,
        title: t("resetModeMixedTitle"),
        flag: "--mixed",
        desc: t("resetModeMixedDesc"),
        badge: t("resetModeDefault"),
        tone: "accent" as const,
      },
      {
        mode: "hard" as const,
        title: t("resetModeHardTitle"),
        flag: "--hard",
        desc: t("resetModeHardDesc"),
        badge: t("resetModeDanger"),
        tone: "danger" as const,
      },
    ] as const;

  const toneVars = (tone: "success" | "accent" | "danger") => {
    if (tone === "danger") {
      return { bg: "var(--danger-soft)", fg: "var(--danger)", border: "var(--danger)" };
    }
    if (tone === "success") {
      return { bg: "var(--success-soft)", fg: "var(--success)", border: "var(--success)" };
    }
    return { bg: "var(--accent-soft)", fg: "var(--accent)", border: "var(--accent)" };
  };

  return (
    <Show when={activeDialog()}>
      {(dlg) => (
        <Portal>
          <div
            class="modal-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/36 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) cancelActiveDialog();
            }}
          >
            {/* Confirm Dialog */}
            <Show when={dlg().kind === "confirm"}>
              {(() => {
                const cur = dlg() as Extract<ReturnType<typeof dlg>, { kind: "confirm" }>;
                const opts = cur.options;
                return (
                  <div class="modal-card glass-float glass-refract-rim flex w-full max-w-md flex-col gap-3 rounded-2xl p-4">
                    <div class="flex items-start justify-between gap-2">
                      <div class="flex items-center gap-2">
                        <Show
                          when={opts.danger}
                          fallback={<HelpCircle size={16} style={{ color: "var(--accent)" }} />}
                        >
                          <AlertTriangle size={16} style={{ color: "var(--danger)" }} />
                        </Show>
                        <h3 class="text-[14.5px] font-semibold">{opts.title}</h3>
                      </div>
                      <button
                        type="button"
                        class="glass-btn !p-1 shrink-0"
                        onClick={() => resolveConfirm(false)}
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <p class="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                      {opts.description}
                    </p>

                    <Show when={opts.detail}>
                      <div
                        class="rounded-xl px-3 py-2 font-mono text-[11.5px] text-[var(--text-primary)] break-all select-text"
                        style={{
                          background: "var(--glass-bg-subtle)",
                          border: "1px solid var(--divider)",
                        }}
                      >
                        {opts.detail}
                      </div>
                    </Show>

                    <Show when={opts.warning}>
                      <div
                        class="flex items-start gap-2 rounded-xl px-3 py-2 text-[11.5px] leading-relaxed"
                        style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
                      >
                        <AlertTriangle size={14} class="mt-0.5 shrink-0" />
                        <span>{opts.warning}</span>
                      </div>
                    </Show>

                    <div
                      class="mt-1 flex justify-end gap-2 border-t pt-3"
                      style={{ "border-color": "var(--divider)" }}
                    >
                      <button
                        type="button"
                        class="glass-btn"
                        onClick={() => resolveConfirm(false)}
                      >
                        {opts.cancelLabel ?? t("cancel")}
                      </button>
                      <button
                        type="button"
                        class={`glass-btn ${opts.danger ? "glass-btn-danger font-semibold" : "glass-btn-primary"}`}
                        onClick={() => resolveConfirm(true)}
                      >
                        {opts.confirmLabel ?? t("confirm")}
                      </button>
                    </div>
                  </div>
                );
              })()}
            </Show>

            {/* Prompt Dialog */}
            <Show when={dlg().kind === "prompt"}>
              {(() => {
                const cur = dlg() as Extract<ReturnType<typeof dlg>, { kind: "prompt" }>;
                const opts = cur.options;
                const canConfirm = () => opts.allowEmpty || inputVal().trim().length > 0;
                return (
                  <div class="modal-card glass-float glass-refract-rim flex w-full max-w-md flex-col gap-3 rounded-2xl p-4">
                    <div class="flex items-start justify-between gap-2">
                      <div class="flex items-center gap-2">
                        <Pencil size={15} style={{ color: "var(--accent)" }} />
                        <h3 class="text-[14.5px] font-semibold">{opts.title}</h3>
                      </div>
                      <button
                        type="button"
                        class="glass-btn !p-1 shrink-0"
                        onClick={() => cancelActiveDialog()}
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <Show when={opts.description}>
                      <p class="text-[12px] leading-relaxed text-[var(--text-secondary)]">
                        {opts.description}
                      </p>
                    </Show>

                    <Show when={opts.detail}>
                      <div
                        class="rounded-xl px-3 py-1.5 font-mono text-[11px] text-[var(--text-secondary)] truncate"
                        style={{
                          background: "var(--glass-bg-subtle)",
                          border: "1px solid var(--divider)",
                        }}
                        title={opts.detail}
                      >
                        {opts.detail}
                      </div>
                    </Show>

                    <div class="flex flex-col gap-1">
                      <Show when={opts.label}>
                        <label class="text-[11.5px] font-medium text-[var(--text-secondary)]">
                          {opts.label}
                        </label>
                      </Show>
                      <input
                        ref={promptInputRef}
                        class="glass-input w-full text-[12.5px]"
                        placeholder={opts.placeholder ?? ""}
                        autocomplete="off"
                        autocapitalize="off"
                        spellcheck={false}
                        autocorrect="off"
                        value={inputVal()}
                        onInput={(e) => setInputVal(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            submitPrompt();
                          }
                        }}
                      />
                    </div>

                    <div
                      class="mt-1 flex justify-end gap-2 border-t pt-3"
                      style={{ "border-color": "var(--divider)" }}
                    >
                      <button
                        type="button"
                        class="glass-btn"
                        onClick={() => cancelActiveDialog()}
                      >
                        {opts.cancelLabel ?? t("cancel")}
                      </button>
                      <button
                        type="button"
                        class="glass-btn glass-btn-primary"
                        disabled={!canConfirm()}
                        onClick={() => submitPrompt()}
                      >
                        {opts.confirmLabel ?? t("confirm")}
                      </button>
                    </div>
                  </div>
                );
              })()}
            </Show>

            {/* Reset Mode Picker Dialog */}
            <Show when={dlg().kind === "reset"}>
              {(() => {
                const cur = dlg() as Extract<ReturnType<typeof dlg>, { kind: "reset" }>;
                const opts = cur.options;
                return (
                  <div class="modal-card glass-float glass-refract-rim flex w-full max-w-lg flex-col gap-3 rounded-2xl p-4">
                    <div class="flex items-start justify-between gap-2">
                      <div class="flex min-w-0 items-center gap-2">
                        <RotateCcw
                          size={15}
                          class="shrink-0"
                          style={{
                            color: resetMode() === "hard" ? "var(--danger)" : "var(--accent)",
                          }}
                        />
                        <h3 class="truncate text-[14.5px] font-semibold">
                          {t("resetDialogTitle")}
                        </h3>
                        <span
                          class="shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                          style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                        >
                          {opts.targetLabel}
                        </span>
                      </div>
                      <button
                        type="button"
                        class="glass-btn !p-1 shrink-0"
                        onClick={() => cancelActiveDialog()}
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <Show when={opts.targetSummary}>
                      <div
                        class="rounded-xl px-3 py-1.5 text-[11.5px] text-[var(--text-secondary)] truncate"
                        style={{
                          background: "var(--glass-bg-subtle)",
                          border: "1px solid var(--divider)",
                        }}
                        title={opts.targetSummary}
                      >
                        {opts.targetSummary}
                      </div>
                    </Show>

                    <div class="flex flex-col gap-2">
                      <For each={resetChoices()}>
                        {(item) => {
                          const selected = () => resetMode() === item.mode;
                          const colors = toneVars(item.tone);
                          return (
                            <button
                              type="button"
                              class="glass-card flex flex-col gap-1 rounded-xl p-3 text-left transition-all cursor-pointer"
                              style={{
                                "border-color": selected() ? colors.border : undefined,
                                background: selected() ? colors.bg : undefined,
                                "box-shadow": selected()
                                  ? `0 0 0 1px ${colors.border}`
                                  : undefined,
                              }}
                              onClick={() => setResetMode(item.mode)}
                            >
                              <div class="flex items-center justify-between gap-2">
                                <div class="flex items-center gap-2">
                                  <span
                                    class="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border"
                                    style={{
                                      "border-color": selected()
                                        ? colors.fg
                                        : "var(--text-muted)",
                                    }}
                                  >
                                    <Show when={selected()}>
                                      <span
                                        class="h-2 w-2 rounded-full"
                                        style={{ background: colors.fg }}
                                      />
                                    </Show>
                                  </span>
                                  <span class="text-[12.5px] font-semibold text-[var(--text-primary)]">
                                    {item.title}
                                  </span>
                                  <span class="font-mono text-[11px] text-[var(--text-muted)]">
                                    {item.flag}
                                  </span>
                                </div>
                                <span
                                  class="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                                  style={{ background: colors.bg, color: colors.fg }}
                                >
                                  {item.badge}
                                </span>
                              </div>
                              <p class="pl-5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                                {item.desc}
                              </p>
                            </button>
                          );
                        }}
                      </For>
                    </div>

                    <Show when={resetMode() === "hard"}>
                      <div
                        class="flex items-start gap-2 rounded-xl px-3 py-2 text-[11.5px] leading-relaxed"
                        style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
                      >
                        <AlertTriangle size={14} class="mt-0.5 shrink-0" />
                        <span>{t("resetHardWarning")}</span>
                      </div>
                    </Show>

                    <div
                      class="mt-1 flex justify-end gap-2 border-t pt-3"
                      style={{ "border-color": "var(--divider)" }}
                    >
                      <button
                        type="button"
                        class="glass-btn"
                        onClick={() => cancelActiveDialog()}
                      >
                        {t("cancel")}
                      </button>
                      <button
                        type="button"
                        class={`glass-btn ${
                          resetMode() === "hard"
                            ? "glass-btn-danger font-semibold"
                            : "glass-btn-primary"
                        }`}
                        onClick={() => submitReset()}
                      >
                        {resetMode() === "hard"
                          ? t("resetConfirmHard")
                          : `${t("reset")} (--${resetMode()})`}
                      </button>
                    </div>
                  </div>
                );
              })()}
            </Show>
          </div>
        </Portal>
      )}
    </Show>
  );
}

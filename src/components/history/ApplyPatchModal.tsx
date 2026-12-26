import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { FileUp, X } from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import { activeRepoPath, handleError, notify, t } from "@/stores/appStore";

interface ApplyPatchModalProps {
  open: boolean;
  onClose: () => void;
  onApplied: () => void | Promise<void>;
}

export function ApplyPatchModal(props: ApplyPatchModalProps) {
  let patchPathInputRef: HTMLInputElement | undefined;
  const [patchPath, setPatchPath] = createSignal("");
  const [asCommits, setAsCommits] = createSignal(false);
  const [running, setRunning] = createSignal(false);

  createEffect(() => {
    if (!props.open) {
      setRunning(false);
      return;
    }
    setPatchPath("");
    setAsCommits(false);
    requestAnimationFrame(() => patchPathInputRef?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !running()) {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  const browseFile = async () => {
    const sel = await open({
      multiple: false,
      directory: false,
      filters: [{ name: t("patchFilterName"), extensions: ["patch", "diff"] }],
    });
    if (typeof sel === "string") {
      setPatchPath(sel);
    }
  };

  const handleApply = async () => {
    const p = activeRepoPath();
    const fp = patchPath().trim();
    if (!p || !fp || running()) return;
    setRunning(true);
    try {
      const msg = await ipc.applyPatch(p, fp, asCommits());
      props.onClose();
      notify("success", msg || t("applyPatchDone"));
      await props.onApplied();
    } catch (err) {
      handleError(err);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Show when={props.open}>
      <Portal>
        <div
          class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !running()) props.onClose();
          }}
        >
          <div class="modal-card glass-float glass-refract-rim flex w-full max-w-md flex-col gap-3 rounded-2xl p-4">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <FileUp size={15} style={{ color: "var(--accent)" }} />
                <h3 class="text-[14.5px] font-semibold">{t("applyPatchDialogTitle")}</h3>
              </div>
              <button
                type="button"
                class="glass-btn !p-1"
                disabled={running()}
                onClick={() => props.onClose()}
              >
                <X size={14} />
              </button>
            </div>

            <div class="flex flex-col gap-1">
              <label class="text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("applyPatchFileLabel")}
              </label>
              <div class="flex gap-1.5">
                <input
                  ref={patchPathInputRef}
                  class="glass-input flex-1 font-mono text-[12px]"
                  placeholder={t("applyPatchFilePlaceholder")}
                  disabled={running()}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={patchPath()}
                  onInput={(e) => setPatchPath(e.currentTarget.value)}
                />
                <button
                  type="button"
                  class="glass-btn !px-2.5 text-[11.5px]"
                  disabled={running()}
                  onClick={() => void browseFile()}
                >
                  {t("applyPatchChooseFile")}
                </button>
              </div>
            </div>

            <div class="flex flex-col gap-2">
              <button
                type="button"
                class="glass-card flex flex-col gap-1 rounded-xl p-2.5 text-left transition-all cursor-pointer"
                style={{
                  "border-color": !asCommits() ? "var(--accent)" : undefined,
                  background: !asCommits() ? "var(--accent-soft)" : undefined,
                  "box-shadow": !asCommits() ? "0 0 0 1px var(--accent)" : undefined,
                }}
                onClick={() => setAsCommits(false)}
              >
                <span class="text-[12px] font-semibold text-[var(--text-primary)]">
                  {t("applyPatchModeWorktree")}
                </span>
                <span class="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {t("applyPatchModeWorktreeDesc")}
                </span>
              </button>

              <button
                type="button"
                class="glass-card flex flex-col gap-1 rounded-xl p-2.5 text-left transition-all cursor-pointer"
                style={{
                  "border-color": asCommits() ? "var(--purple)" : undefined,
                  background: asCommits() ? "var(--purple-soft)" : undefined,
                  "box-shadow": asCommits() ? "0 0 0 1px var(--purple)" : undefined,
                }}
                onClick={() => setAsCommits(true)}
              >
                <span class="text-[12px] font-semibold text-[var(--text-primary)]">
                  {t("applyPatchModeCommits")}
                </span>
                <span class="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {t("applyPatchModeCommitsDesc")}
                </span>
              </button>
            </div>

            <div
              class="mt-1 flex justify-end gap-2 border-t pt-3"
              style={{ "border-color": "var(--divider)" }}
            >
              <button
                type="button"
                class="glass-btn"
                disabled={running()}
                onClick={() => props.onClose()}
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                class="glass-btn glass-btn-primary"
                disabled={running() || !patchPath().trim()}
                onClick={() => void handleApply()}
              >
                {t("applyPatchAction")}
              </button>
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  );
}

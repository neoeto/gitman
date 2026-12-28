import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { Layers, X } from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import { GlassSelect } from "@/components/common/GlassSelect";
import {
  activeRepoPath,
  addWtModalOpen,
  handleError,
  notify,
  openPathAsTab,
  refreshWorktrees,
  refs,
  setAddWtModalOpen,
  t,
} from "@/stores/appStore";

export function AddWorktreeModal() {
  let newBranchInputRef: HTMLInputElement | undefined;
  let targetPathInputRef: HTMLInputElement | undefined;
  const [mode, setMode] = createSignal<"new" | "existing" | "detach">("new");
  const [branch, setBranch] = createSignal("");
  const [newBranch, setNewBranch] = createSignal("");
  const [targetPath, setTargetPath] = createSignal("");
  const [openAfter, setOpenAfter] = createSignal(true);
  const [submitting, setSubmitting] = createSignal(false);

  createEffect(() => {
    if (!addWtModalOpen()) return;
    const currentMode = mode();
    requestAnimationFrame(() => {
      if (currentMode === "new") {
        newBranchInputRef?.focus();
      } else if (currentMode === "detach") {
        targetPathInputRef?.focus();
      }
    });
  });

  const localBranches = createMemo(() => refs().filter((r) => r.kind === "local"));

  const pickDir = async () => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      const slug = (mode() === "new" ? newBranch() : branch()).replace(/[^a-zA-Z0-9_-]/g, "-") || "wt";
      setTargetPath(`${selected}/${slug}`);
    }
  };

  const suggestPath = (name: string) => {
    const p = activeRepoPath();
    if (!p || !name.trim()) return;
    const slug = name.trim().replace(/[^a-zA-Z0-9_-]/g, "-");
    setTargetPath(`${p}-${slug}`);
  };

  const submit = async () => {
    const p = activeRepoPath();
    const tp = targetPath().trim();
    if (!p || !tp) return;
    setSubmitting(true);
    try {
      await ipc.addWorktree(
        p,
        tp,
        mode() === "existing" ? branch() : null,
        mode() === "new" ? newBranch().trim() : null,
        null,
        mode() === "detach"
      );
      notify("success", t("wtCreated"));
      setAddWtModalOpen(false);
      await refreshWorktrees(p);
      if (openAfter()) {
        await openPathAsTab(tp, true);
      }
      setNewBranch("");
      setTargetPath("");
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Show when={addWtModalOpen()}>
      <div class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4">
        <div class="modal-card glass-float w-full max-w-md rounded-2xl p-4 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="flex items-center gap-2 text-[14.5px] font-semibold">
              <Layers size={15} style={{ color: "var(--purple)" }} />
              {t("addWorktree")}
            </h3>
            <button class="glass-btn !p-1" onClick={() => setAddWtModalOpen(false)}>
              <X size={14} />
            </button>
          </div>

          <div class="flex gap-1 rounded-xl p-1" style={{ background: "var(--glass-bg-subtle)" }}>
            <button class={`glass-pill-tab flex-1 justify-center text-[12px] ${mode() === "new" ? "active" : ""}`} onClick={() => setMode("new")}>
              {t("wtModeNewBranch")}
            </button>
            <button class={`glass-pill-tab flex-1 justify-center text-[12px] ${mode() === "existing" ? "active" : ""}`} onClick={() => setMode("existing")}>
              {t("wtModeExisting")}
            </button>
            <button class={`glass-pill-tab flex-1 justify-center text-[12px] ${mode() === "detach" ? "active" : ""}`} onClick={() => setMode("detach")}>
              {t("wtModeDetached")}
            </button>
          </div>

          <Show when={mode() === "new"}>
            <div>
              <label class="mb-1 block text-[11.5px] text-[var(--text-secondary)]">{t("wtNewBranchName")}</label>
              <input
                ref={newBranchInputRef}
                class="glass-input w-full"
                placeholder={t("newBranchNamePlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={newBranch()}
                onInput={(e) => {
                  setNewBranch(e.currentTarget.value);
                  suggestPath(e.currentTarget.value);
                }}
              />
            </div>
          </Show>

          <Show when={mode() === "existing"}>
            <div>
              <label class="mb-1 block text-[11.5px] text-[var(--text-secondary)]">{t("wtBranchLabel")}</label>
              <GlassSelect
                class="w-full"
                searchable
                searchPlaceholder={t("localBranchSearchPlaceholder")}
                emptyText={t("noMatchingLocalBranches")}
                placeholder={t("wtSelectBranchPlaceholder")}
                value={branch()}
                options={localBranches().map((b) => ({
                  value: b.name,
                  label: b.name,
                  hint: b.checkedOutIn ? t("wtBranchInUse") : undefined,
                }))}
                onChange={(val) => {
                  setBranch(val);
                  suggestPath(val);
                }}
              />
            </div>
          </Show>

          <div>
            <label class="mb-1 block text-[11.5px] text-[var(--text-secondary)]">{t("wtDirectoryLabel")}</label>
            <div class="flex gap-1.5">
              <input
                ref={targetPathInputRef}
                class="glass-input flex-1 font-mono text-[11.5px]"
                placeholder={t("wtDirectoryPlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={targetPath()}
                onInput={(e) => setTargetPath(e.currentTarget.value)}
              />
              <button class="glass-btn !px-2.5 text-[11.5px]" onClick={() => void pickDir()}>
                {t("browse")}
              </button>
            </div>
          </div>

          <label class="flex items-center gap-2 text-[12px] cursor-pointer">
            <input type="checkbox" checked={openAfter()} onChange={(e) => setOpenAfter(e.currentTarget.checked)} />
            {t("wtOpenAfterCreate")}
          </label>

          <div class="flex justify-end gap-2 pt-2 border-t" style={{ "border-color": "var(--divider)" }}>
            <button class="glass-btn" onClick={() => setAddWtModalOpen(false)}>
              {t("cancel")}
            </button>
            <button class="glass-btn glass-btn-primary" disabled={submitting() || !targetPath().trim()} onClick={() => void submit()}>
              {submitting() ? t("wtCreating") : t("confirm")}
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
}

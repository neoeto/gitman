import { createEffect, createSignal, Show } from "solid-js";
import { Boxes, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import {
  activeRepoPath,
  addSubmoduleModalOpen,
  busyTask,
  runWithProgress,
  setAddSubmoduleModalOpen,
  t,
} from "@/stores/appStore";

export function AddSubmoduleModal() {
  let urlInputRef: HTMLInputElement | undefined;
  const [url, setUrl] = createSignal("");
  const [path, setPath] = createSignal("");
  const [branch, setBranch] = createSignal("");

  createEffect(() => {
    if (!addSubmoduleModalOpen()) return;
    requestAnimationFrame(() => urlInputRef?.focus());
  });

  const close = () => {
    setAddSubmoduleModalOpen(false);
    setUrl("");
    setPath("");
    setBranch("");
  };

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    const repo = activeRepoPath();
    const u = url().trim();
    if (!repo || !u) return;
    const p = path().trim() || null;
    const b = branch().trim() || null;
    close();
    await runWithProgress(`${t("addSubmodule")} ${p || u}`, (jobId, push) =>
      ipc.addSubmodule(jobId, repo, u, p, b, push)
    );
  };

  return (
    <Show when={addSubmoduleModalOpen()}>
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div class="glass-float w-full max-w-[460px] rounded-2xl p-4 shadow-2xl">
          <div class="mb-3 flex items-center justify-between">
            <div class="flex items-center gap-2">
              <Boxes size={16} style={{ color: "var(--accent)" }} />
              <h3 class="text-[14px] font-semibold">{t("addSubmoduleTitle")}</h3>
            </div>
            <button
              type="button"
              class="glass-btn !p-1"
              onClick={close}
              title={t("close")}
            >
              <X size={14} />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} class="space-y-3">
            <div>
              <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("submoduleUrlLabel")}
              </label>
              <input
                ref={urlInputRef}
                class="glass-input w-full text-[12px] font-mono"
                placeholder={t("submoduleUrlPlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={url()}
                onInput={(e) => setUrl(e.currentTarget.value)}
                autofocus
                required
              />
            </div>

            <div>
              <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("submodulePathLabel")}
              </label>
              <input
                class="glass-input w-full text-[12px] font-mono"
                placeholder={t("submodulePathPlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={path()}
                onInput={(e) => setPath(e.currentTarget.value)}
              />
            </div>

            <div>
              <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("submoduleBranchLabel")}
              </label>
              <input
                class="glass-input w-full text-[12px]"
                placeholder={t("submoduleBranchPlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={branch()}
                onInput={(e) => setBranch(e.currentTarget.value)}
              />
            </div>

            <div class="flex items-center justify-end gap-2 pt-2">
              <button type="button" class="glass-btn text-[12px]" onClick={close}>
                {t("cancel")}
              </button>
              <button
                type="submit"
                class="glass-btn glass-btn-primary text-[12px]"
                disabled={!url().trim() || !!busyTask()}
              >
                {t("addSubmodule")}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Show>
  );
}

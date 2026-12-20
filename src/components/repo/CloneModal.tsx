import { createSignal, Show } from "solid-js";
import { Cloud, X } from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import { cloneModalOpen, openPathAsTab, runWithProgress, setCloneModalOpen, t } from "@/stores/appStore";

export function CloneModal() {
  const [url, setUrl] = createSignal("");
  const [parentDir, setParentDir] = createSignal("");

  const pickParent = async () => {
    const sel = await open({ directory: true, multiple: false });
    if (typeof sel === "string") setParentDir(sel);
  };

  const repoNameFromUrl = (u: string) => {
    const clean = u.trim().replace(/\/+$/, "").replace(/\.git$/, "");
    return clean.split(/[/:]/).pop() || "repo";
  };

  const submit = async () => {
    const u = url().trim();
    const pd = parentDir().trim();
    if (!u || !pd) return;
    const target = `${pd}/${repoNameFromUrl(u)}`;
    setCloneModalOpen(false);
    await runWithProgress(t("cloneRepo"), async (jobId, push) => {
      await ipc.cloneRepository(jobId, u, target, push);
      await openPathAsTab(target);
    });
    setUrl("");
  };

  return (
    <Show when={cloneModalOpen()}>
      <div class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4">
        <div class="modal-card glass-float w-full max-w-md rounded-2xl p-4 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="flex items-center gap-2 text-[14.5px] font-semibold">
              <Cloud size={15} style={{ color: "var(--accent)" }} />
              {t("cloneRepo")}
            </h3>
            <button class="glass-btn !p-1" onClick={() => setCloneModalOpen(false)}>
              <X size={14} />
            </button>
          </div>
          <div>
            <label class="mb-1 block text-[11.5px] text-[var(--text-secondary)]">Repository URL</label>
            <input
              class="glass-input w-full font-mono text-[12px]"
              placeholder="https://github.com/org/repo.git"
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              autocorrect="off"
              value={url()}
              onInput={(e) => setUrl(e.currentTarget.value)}
            />
          </div>
          <div>
            <label class="mb-1 block text-[11.5px] text-[var(--text-secondary)]">Destination Parent Folder</label>
            <div class="flex gap-1.5">
              <input
                class="glass-input flex-1 font-mono text-[12px]"
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={parentDir()}
                onInput={(e) => setParentDir(e.currentTarget.value)}
              />
              <button class="glass-btn !px-2.5 text-[11.5px]" onClick={() => void pickParent()}>
                Browse
              </button>
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2 border-t" style={{ "border-color": "var(--divider)" }}>
            <button class="glass-btn" onClick={() => setCloneModalOpen(false)}>
              {t("cancel")}
            </button>
            <button class="glass-btn glass-btn-primary" disabled={!url().trim() || !parentDir().trim()} onClick={() => void submit()}>
              {t("cloneRepo")}
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
}

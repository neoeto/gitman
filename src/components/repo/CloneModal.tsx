import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { CloudDownload, FolderOpen, GitBranch, X } from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import {
  busyTask,
  cloneModalOpen,
  openPathAsTab,
  runWithProgress,
  setCloneModalOpen,
  t,
} from "@/stores/appStore";
import { GlassSelect, type GlassSelectOption } from "@/components/common/GlassSelect";

const LAST_CLONE_PARENT_KEY = "gitman:lastCloneParentDir";

function deriveRepoNameFromUrl(raw: string): string {
  const clean = raw
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/[\\/]+$/, "")
    .replace(/\.git$/i, "");
  if (!clean) return "";
  const seg = clean.split(/[/:\\]/).filter(Boolean).pop() ?? "";
  return seg.replace(/[^a-zA-Z0-9._-]/g, "-");
}

function isPlausibleGitUrl(raw: string): boolean {
  const u = raw.trim();
  if (!u || u.startsWith("-") || /\s/.test(u)) return false;
  if (/^(https?|ssh|git|file):\/\/.+/i.test(u)) return true;
  if (/^[a-zA-Z0-9._-]+@[^:/\s]+:[^\s]+$/.test(u)) return true;
  if (/^(\/|[a-zA-Z]:[\\/]|~\/).+/.test(u)) return true;
  return false;
}

export function CloneModal() {
  const [url, setUrl] = createSignal("");
  const [parentDir, setParentDir] = createSignal(
    (() => {
      try {
        return window.localStorage.getItem(LAST_CLONE_PARENT_KEY) ?? "";
      } catch {
        return "";
      }
    })()
  );
  const [folderName, setFolderName] = createSignal("");
  const [folderEdited, setFolderEdited] = createSignal(false);
  const [branch, setBranch] = createSignal("");
  const [depth, setDepth] = createSignal<string>("full");
  const [recurseSubmodules, setRecurseSubmodules] = createSignal(false);

  // Auto-sync folder name from URL until user manually customizes it
  createEffect(() => {
    const derived = deriveRepoNameFromUrl(url());
    if (!folderEdited()) {
      setFolderName(derived);
    }
  });

  const urlValid = createMemo(() => {
    const u = url().trim();
    return u.length === 0 || isPlausibleGitUrl(u);
  });

  const effectiveFolderName = createMemo(
    () => folderName().trim() || deriveRepoNameFromUrl(url())
  );

  const targetPreview = createMemo(() => {
    const pd = parentDir().trim().replace(/[\\/]+$/, "");
    const fn = effectiveFolderName();
    if (!pd) return "";
    if (!fn) return pd;
    const sep = pd.includes("\\") ? "\\" : "/";
    return `${pd}${sep}${fn}`;
  });

  const canSubmit = createMemo(
    () =>
      !busyTask() &&
      isPlausibleGitUrl(url()) &&
      parentDir().trim().length > 0 &&
      effectiveFolderName().length > 0
  );

  const depthOptions = createMemo<GlassSelectOption[]>(() => [
    { value: "full", label: t("cloneDepthFull") },
    { value: "1", label: t("cloneDepth1") },
    { value: "10", label: t("cloneDepth10") },
    { value: "50", label: t("cloneDepth50") },
  ]);

  const pickParent = async () => {
    const sel = await open({
      directory: true,
      multiple: false,
      defaultPath: parentDir().trim() || undefined,
    });
    if (typeof sel === "string") {
      setParentDir(sel);
      try {
        window.localStorage.setItem(LAST_CLONE_PARENT_KEY, sel);
      } catch {
        // ignore storage errors
      }
    }
  };

  const resetAndClose = () => {
    setCloneModalOpen(false);
    setUrl("");
    setFolderName("");
    setFolderEdited(false);
    setBranch("");
    setDepth("full");
    setRecurseSubmodules(false);
  };

  const submit = async (e?: Event) => {
    e?.preventDefault();
    if (!canSubmit()) return;
    const u = url().trim();
    const target = targetPreview();
    const pd = parentDir().trim();
    const b = branch().trim() || null;
    const d = depth() === "full" ? null : Number(depth());
    const sub = recurseSubmodules();

    try {
      window.localStorage.setItem(LAST_CLONE_PARENT_KEY, pd);
    } catch {
      // ignore
    }

    resetAndClose();
    await runWithProgress(`${t("cloneRepo")} ${effectiveFolderName()}`, async (jobId, push) => {
      await ipc.cloneRepository(
        jobId,
        u,
        target,
        { branch: b, depth: d, recurseSubmodules: sub },
        push
      );
      await openPathAsTab(target);
    });
  };

  return (
    <Show when={cloneModalOpen()}>
      <div
        class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) resetAndClose();
        }}
      >
        <form
          class="modal-card glass-float glass-refract-rim w-full max-w-lg rounded-2xl p-4 space-y-3"
          onSubmit={(e) => void submit(e)}
        >
          <div class="flex items-center justify-between">
            <h3 class="flex items-center gap-2 text-[14.5px] font-semibold">
              <CloudDownload size={16} style={{ color: "var(--accent)" }} />
              {t("cloneFromUrl")}
            </h3>
            <button
              type="button"
              class="glass-btn !p-1"
              onClick={resetAndClose}
              title={t("close")}
            >
              <X size={14} />
            </button>
          </div>

          {/* URL */}
          <div>
            <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
              {t("cloneUrlLabel")}
            </label>
            <input
              class="glass-input w-full font-mono text-[12px]"
              placeholder={t("cloneUrlPlaceholder")}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              autocorrect="off"
              value={url()}
              onInput={(e) => setUrl(e.currentTarget.value)}
              autofocus
            />
            <Show when={!urlValid()}>
              <div class="mt-1 text-[11px]" style={{ color: "var(--danger)" }}>
                {t("cloneUrlInvalid")}
              </div>
            </Show>
          </div>

          {/* Parent Dir */}
          <div>
            <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
              {t("cloneParentDirLabel")}
            </label>
            <div class="flex gap-1.5">
              <input
                class="glass-input flex-1 font-mono text-[12px]"
                placeholder={t("cloneParentDirPlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={parentDir()}
                onInput={(e) => setParentDir(e.currentTarget.value)}
              />
              <button
                type="button"
                class="glass-btn !px-2.5 text-[11.5px] shrink-0"
                onClick={() => void pickParent()}
              >
                <FolderOpen size={12.5} />
                <span>{t("cloneBrowse")}</span>
              </button>
            </div>
          </div>

          {/* Folder Name */}
          <div>
            <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
              {t("cloneFolderNameLabel")}
            </label>
            <input
              class="glass-input w-full font-mono text-[12px]"
              placeholder={t("cloneFolderNamePlaceholder")}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              autocorrect="off"
              value={folderName()}
              onInput={(e) => {
                const v = e.currentTarget.value;
                setFolderName(v);
                setFolderEdited(v.trim().length > 0);
              }}
            />
            <Show when={targetPreview()}>
              <div
                class="mt-1.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-mono text-[var(--text-secondary)]"
                style={{ background: "var(--glass-pill-bg)" }}
              >
                <span class="shrink-0 text-[var(--text-muted)]">{t("cloneTargetPreview")}:</span>
                <span class="truncate select-text">{targetPreview()}</span>
              </div>
            </Show>
          </div>

          {/* Optional Branch + Clone Depth */}
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
                <GitBranch size={11.5} class="opacity-70" />
                <span>{t("cloneBranchLabel")}</span>
              </label>
              <input
                class="glass-input w-full text-[12px]"
                placeholder={t("cloneBranchPlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={branch()}
                onInput={(e) => setBranch(e.currentTarget.value)}
              />
            </div>

            <div>
              <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("cloneDepthLabel")}
              </label>
              <GlassSelect
                class="w-full"
                size="md"
                value={depth()}
                options={depthOptions()}
                onChange={setDepth}
              />
            </div>
          </div>

          {/* Recurse submodules */}
          <label class="flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={recurseSubmodules()}
              onChange={(e) => setRecurseSubmodules(e.currentTarget.checked)}
            />
            <span>{t("cloneRecurseSubmodules")}</span>
          </label>

          {/* Footer */}
          <div
            class="flex justify-end gap-2 pt-2.5 border-t"
            style={{ "border-color": "var(--divider)" }}
          >
            <button type="button" class="glass-btn" onClick={resetAndClose}>
              {t("cancel")}
            </button>
            <button
              type="submit"
              class="glass-btn glass-btn-primary"
              disabled={!canSubmit()}
            >
              <CloudDownload size={13} />
              <span>{t("cloneStartAction")}</span>
            </button>
          </div>
        </form>
      </div>
    </Show>
  );
}

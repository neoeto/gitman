import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Archive, Check, GitBranch, Maximize2, Minimize2, Play, Trash2, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { formatRelativeTime } from "@/lib/langLoader";
import type { ParsedDiff, StashFileChange } from "@/lib/types";
import {
  activeRepoPath,
  handleError,
  notify,
  prefs,
  refreshAllActiveRepo,
  setStashPreviewTarget,
  stashPreviewTarget,
  t,
} from "@/stores/appStore";
import { confirmDialog, promptDialog } from "@/stores/dialogStore";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";

export function StashPreviewModal() {
  const [files, setFiles] = createSignal<StashFileChange[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [selectedFile, setSelectedFile] = createSignal<StashFileChange | null>(null);
  const [fileDiff, setFileDiff] = createSignal<ParsedDiff | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [maximized, setMaximized] = createSignal(false);

  let loadSeq = 0;
  let diffSeq = 0;

  const statusColor = (code: string) => {
    switch (code) {
      case "A":
        return "var(--success)";
      case "D":
        return "var(--danger)";
      case "R":
      case "C":
        return "var(--purple)";
      default:
        return "var(--accent)";
    }
  };

  const openFile = async (refName: string, file: StashFileChange) => {
    const p = activeRepoPath();
    if (!p) return;
    setSelectedFile(file);
    const seq = ++diffSeq;
    try {
      const d = await ipc.getStashFileDiff(
        p,
        refName,
        file.path,
        file.isUntracked,
        prefs().ignoreWhitespace,
        3
      );
      if (seq === diffSeq) {
        setFileDiff(d);
      }
    } catch (err) {
      if (seq === diffSeq) handleError(err);
    }
  };

  createEffect(() => {
    const st = stashPreviewTarget();
    const p = activeRepoPath();
    if (!st || !p) {
      setFiles([]);
      setSelectedFile(null);
      setFileDiff(null);
      setMaximized(false);
      return;
    }

    const seq = ++loadSeq;
    setLoading(true);
    setFiles([]);
    setSelectedFile(null);
    setFileDiff(null);
    setMaximized(false);

    void (async () => {
      try {
        const list = await ipc.getStashFiles(p, st.refName);
        if (seq !== loadSeq) return;
        setFiles(list);
        if (list.length > 0) {
          void openFile(st.refName, list[0]);
        }
      } catch (err) {
        if (seq === loadSeq) {
          handleError(err);
          setStashPreviewTarget(null);
        }
      } finally {
        if (seq === loadSeq) setLoading(false);
      }
    })();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy()) {
        e.preventDefault();
        e.stopPropagation();
        if (maximized()) {
          setMaximized(false);
        } else {
          setStashPreviewTarget(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  createEffect(
    on(
      () => prefs().ignoreWhitespace,
      () => {
        const st = stashPreviewTarget();
        const cur = selectedFile();
        if (st && cur) {
          void openFile(st.refName, cur);
        }
      },
      { defer: true }
    )
  );

  const handleApply = async (pop: boolean) => {
    const p = activeRepoPath();
    const st = stashPreviewTarget();
    if (!p || !st || busy()) return;
    setBusy(true);
    try {
      await ipc.applyStash(p, st.refName, pop);
      notify("success", pop ? t("stashPoppedToast", { ref: st.refName }) : t("stashAppliedToast", { ref: st.refName }));
      setStashPreviewTarget(null);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleToBranch = async () => {
    const p = activeRepoPath();
    const st = stashPreviewTarget();
    if (!p || !st || busy()) return;
    const name = await promptDialog({
      title: t("stashToBranch"),
      detail: `${st.refName}: ${st.message}`,
      label: t("newBranchNameLabel"),
      placeholder: t("newBranchNamePlaceholder"),
      confirmLabel: t("createBranch"),
    });
    if (!name?.trim()) return;
    setBusy(true);
    try {
      await ipc.stashToBranch(p, name.trim(), st.refName);
      notify("success", t("createdBranchFromStash", { name: name.trim(), ref: st.refName }));
      setStashPreviewTarget(null);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDrop = async () => {
    const p = activeRepoPath();
    const st = stashPreviewTarget();
    if (!p || !st || busy()) return;
    const ok = await confirmDialog({
      title: t("dropStashConfirmTitle"),
      description: t("dropStashConfirmDesc"),
      detail: `${st.refName}: ${st.message}`,
      confirmLabel: t("dropStash"),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await ipc.dropStash(p, st.refName);
      notify("success", t("droppedStashToast", { ref: st.refName }));
      setStashPreviewTarget(null);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={stashPreviewTarget()}>
      {(st) => (
        <Portal>
          <div
            class={`modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 ${
              maximized() ? "p-1.5" : "p-4"
            }`}
            onClick={(e) => {
              if (e.target === e.currentTarget && !busy()) setStashPreviewTarget(null);
            }}
          >
            <div
              class={`modal-card glass-float glass-refract-rim flex w-full flex-col overflow-hidden ${
                maximized()
                  ? "h-full max-w-none rounded-xl"
                  : "h-[80vh] max-w-5xl rounded-2xl"
              }`}
            >
              {/* Header */}
              <div
                class="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4"
                style={{ "border-color": "var(--divider)" }}
              >
                <div class="flex min-w-0 items-center gap-2">
                  <Archive size={15} class="shrink-0" style={{ color: "var(--accent)" }} />
                  <span
                    class="shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                    style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                  >
                    {st().refName}
                  </span>
                  <span class="truncate text-[13px] font-semibold" title={st().message}>
                    {st().message}
                  </span>
                  <span class="hidden md:inline shrink-0 text-[11px] text-[var(--text-muted)]">
                    · {formatRelativeTime(st().authorTime, prefs().lang)}
                  </span>
                </div>

                <div class="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    class="glass-btn glass-btn-primary !py-1 !px-2.5 text-[11px]"
                    disabled={busy()}
                    onClick={() => void handleApply(true)}
                  >
                    <Play size={11} />
                    <span>{t("stashPopShort")}</span>
                  </button>
                  <button
                    type="button"
                    class="glass-btn !py-1 !px-2 text-[11px]"
                    disabled={busy()}
                    onClick={() => void handleApply(false)}
                  >
                    <Check size={11} />
                    <span>{t("stashApplyShort")}</span>
                  </button>
                  <button
                    type="button"
                    class="glass-btn !py-1 !px-2 text-[11px]"
                    disabled={busy()}
                    onClick={() => void handleToBranch()}
                  >
                    <GitBranch size={11} />
                    <span>{t("stashBranchShort")}</span>
                  </button>
                  <button
                    type="button"
                    class="glass-btn glass-btn-danger !py-1 !px-2 text-[11px]"
                    disabled={busy()}
                    onClick={() => void handleDrop()}
                  >
                    <Trash2 size={11} />
                    <span>{t("stashDropShort")}</span>
                  </button>
                  <button
                    type="button"
                    class={`glass-btn !p-1 ${maximized() ? "!border-[var(--accent)]" : ""}`}
                    title={maximized() ? t("restoreDiffView") : t("maximizeDiffView")}
                    onClick={() => setMaximized((v) => !v)}
                  >
                    {maximized() ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                  </button>
                  <button
                    type="button"
                    class="glass-btn !p-1"
                    disabled={busy()}
                    onClick={() => setStashPreviewTarget(null)}
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

              {/* Body */}
              <div class="flex min-h-0 flex-1 overflow-hidden">
                {/* Left: Stashed Files */}
                <div
                  class="flex w-72 shrink-0 flex-col border-r overflow-hidden"
                  style={{ "border-color": "var(--divider)" }}
                >
                  <div
                    class="px-3 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] border-b"
                    style={{ "border-color": "var(--divider)" }}
                  >
                    {files().length} {t("compareFilesChanged")}
                  </div>
                  <div class="flex-1 overflow-y-auto p-2 space-y-0.5">
                    <Show when={loading()}>
                      <div class="py-10 text-center text-[12px] text-[var(--text-muted)]">
                        {t("stashLoading")}
                      </div>
                    </Show>
                    <Show when={!loading() && files().length === 0}>
                      <div class="py-10 text-center text-[12px] text-[var(--text-muted)]">
                        {t("stashPreviewEmpty")}
                      </div>
                    </Show>
                    <For each={files()}>
                      {(f) => (
                        <div
                          class="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11.5px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                          style={{
                            background:
                              selectedFile()?.path === f.path ? "var(--accent-soft)" : undefined,
                          }}
                          onClick={() => void openFile(st().refName, f)}
                        >
                          <span
                            class="w-3.5 shrink-0 font-mono text-[10.5px] font-bold text-center"
                            style={{ color: statusColor(f.status) }}
                          >
                            {f.status}
                          </span>
                          <span class="truncate flex-1" title={f.path}>
                            {f.path}
                          </span>
                          <Show when={f.isUntracked}>
                            <span
                              class="shrink-0 rounded px-1 py-[0.5px] text-[9.5px] font-semibold"
                              style={{ background: "var(--success-soft)", color: "var(--success)" }}
                            >
                              U
                            </span>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </div>

                {/* Right: Diff Viewer */}
                <div class="min-w-0 flex-1 overflow-hidden p-2.5">
                  <HunkDiffViewer
                    diff={fileDiff()}
                    contextSource={
                      selectedFile()
                        ? {
                            kind: "stash",
                            refName: st().refName,
                            filePath: selectedFile()!.path,
                            isUntracked: selectedFile()!.isUntracked,
                          }
                        : null
                    }
                    maximized={maximized()}
                    onToggleMaximize={() => setMaximized((v) => !v)}
                    hideFileHistory
                  />
                </div>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </Show>
  );
}

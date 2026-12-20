import { createEffect, createSignal, For, on, Show } from "solid-js";
import {
  AlertTriangle,
  Check,
  Copy,
  EyeOff,
  FileSearch,
  FolderOpen,
  History,
  Minus,
  Plus,
  Undo2,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import type { ParsedDiff, StatusEntry } from "@/lib/types";
import {
  activeRepoPath,
  attachSheen,
  handleError,
  loadHistory,
  notify,
  prefs,
  refreshAllActiveRepo,
  repoStatus,
  setActiveConflictFile,
  setActiveView,
  setBlameTarget,
  setHistoryFileFilter,
  t,
} from "@/stores/appStore";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import {
  ContextMenu,
  type ContextMenuEntry,
  preventContextMenuSelection,
} from "@/components/common/ContextMenu";
import { confirmDialog } from "@/stores/dialogStore";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

export function ChangesView() {
  const [selected, setSelected] = createSignal<{ entry: StatusEntry; staged: boolean } | null>(null);
  const [diff, setDiff] = createSignal<ParsedDiff | null>(null);
  const [summary, setSummary] = createSignal("");
  const [body, setBody] = createSignal("");
  const [amend, setAmend] = createSignal(false);
  const [signOff, setSignOff] = createSignal(false);
  const [noVerify, setNoVerify] = createSignal(false);
  const [committing, setCommitting] = createSignal(false);
  const [fileMenu, setFileMenu] = createSignal<{
    entry: StatusEntry;
    staged: boolean;
    x: number;
    y: number;
  } | null>(null);

  let containerRef: HTMLDivElement | undefined;
  let leftColRef: HTMLDivElement | undefined;
  let startLeftWidth = layout.changesLeftWidth;
  let startComposerHeight = layout.changesComposerHeight;

  const clampLeftWidth = (next: number) => {
    const totalW = containerRef?.clientWidth ?? window.innerWidth;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.changesLeftWidth.max,
      Math.max(LAYOUT_LIMITS.changesLeftWidth.min, totalW - 320)
    );
    return Math.round(clampNumber(next, LAYOUT_LIMITS.changesLeftWidth.min, dynamicMax));
  };

  const clampComposerHeight = (next: number) => {
    const colH = leftColRef?.clientHeight ?? window.innerHeight;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.changesComposerHeight.max,
      Math.max(LAYOUT_LIMITS.changesComposerHeight.min, colH - 128)
    );
    return Math.round(
      clampNumber(next, LAYOUT_LIMITS.changesComposerHeight.min, dynamicMax)
    );
  };

  const loadDiff = async (entry: StatusEntry, staged: boolean) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const d = await ipc.getFileDiff(
        p,
        entry.path,
        staged,
        entry.untracked,
        prefs().ignoreWhitespace,
        3
      );
      setDiff(d);
    } catch (err) {
      handleError(err);
    }
  };

  createEffect(
    on(
      activeRepoPath,
      () => {
        setSelected(null);
        setDiff(null);
        setFileMenu(null);
      },
      { defer: true }
    )
  );

  createEffect(() => {
    const sel = selected();
    const _ws = prefs().ignoreWhitespace;
    if (sel) {
      void loadDiff(sel.entry, sel.staged);
    }
  });

  const handleAmendToggle = async (checked: boolean) => {
    setAmend(checked);
    const p = activeRepoPath();
    if (checked && p && !summary().trim()) {
      try {
        const last = await ipc.getLastCommitMessage(p);
        const lines = last.split("\n");
        setSummary(lines[0] || "");
        setBody(lines.slice(1).join("\n").trim());
      } catch {
        // ignore
      }
    }
  };

  const handleCommit = async () => {
    const p = activeRepoPath();
    const sum = summary().trim();
    if (!p || !sum) return;
    setCommitting(true);
    try {
      const msg = body().trim() ? `${sum}\n\n${body().trim()}` : sum;
      await ipc.commitChanges(p, msg, amend(), signOff(), noVerify());
      setSummary("");
      setBody("");
      setAmend(false);
      notify("success", t("commit") + " ✓");
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setCommitting(false);
    }
  };

  const handleHunkAction = async (
    hunkIndex: number,
    lineIndices: number[],
    action: "stage" | "unstage" | "discard"
  ) => {
    const p = activeRepoPath();
    const sel = selected();
    if (!p || !sel) return;
    try {
      await ipc.applyHunkOrLines(p, sel.entry.path, sel.staged, hunkIndex, lineIndices, action);
      await refreshAllActiveRepo();
      await loadDiff(sel.entry, sel.staged);
    } catch (err) {
      handleError(err);
    }
  };

  const badgeColor = (code: string) => {
    switch (code) {
      case "A":
      case "?":
        return "var(--success)";
      case "D":
        return "var(--danger)";
      case "R":
        return "var(--purple)";
      case "U":
        return "var(--warning)";
      default:
        return "var(--accent)";
    }
  };

  const handleDiscardEntry = async (entry: StatusEntry) => {
    const rp = activeRepoPath();
    if (!rp) return;
    const ok = await confirmDialog({
      title: t("discardFileTitle"),
      description: entry.untracked ? t("discardUntrackedDesc") : t("discardFileDesc"),
      detail: entry.path,
      warning: t("discardFileWarning"),
      confirmLabel: t("discardConfirm"),
      danger: true,
    });
    if (!ok) return;
    await ipc
      .discardFiles(
        rp,
        entry.untracked ? [] : [entry.path],
        entry.untracked ? [entry.path] : []
      )
      .catch(handleError);
    await refreshAllActiveRepo();
  };

  const joinFullPath = (repoPath: string, relPath: string) => {
    const sep = repoPath.includes("\\") ? "\\" : "/";
    const base = repoPath.replace(/[\\/]+$/, "");
    const rel = relPath.replace(/^[/\\]+/, "").replace(/[\\/]/g, sep);
    return `${base}${sep}${rel}`;
  };

  const openFileHistory = (filePath: string) => {
    setHistoryFileFilter(filePath);
    setActiveView("history");
    void loadHistory(true);
  };

  const buildFileMenuItems = (): ContextMenuEntry[] => {
    const m = fileMenu();
    const rp = activeRepoPath();
    if (!m || !rp) return [];
    const { entry, staged } = m;
    const items: ContextMenuEntry[] = [];

    if (entry.conflicted) {
      items.push({
        kind: "item",
        label: t("resolveConflicts"),
        icon: <AlertTriangle size={13} style={{ color: "var(--danger)" }} />,
        accent: true,
        onSelect: () => {
          setActiveConflictFile(entry.path);
          setActiveView("conflict");
        },
      });
    } else if (staged) {
      items.push({
        kind: "item",
        label: t("unstageFile"),
        icon: <Minus size={13} style={{ color: "var(--accent)" }} />,
        accent: true,
        onSelect: async () => {
          await ipc.unstageFiles(rp, [entry.path]).catch(handleError);
          await refreshAllActiveRepo();
        },
      });
    } else {
      items.push(
        {
          kind: "item",
          label: t("stageFile"),
          icon: <Plus size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: async () => {
            await ipc.stageFiles(rp, [entry.path]).catch(handleError);
            await refreshAllActiveRepo();
          },
        },
        {
          kind: "item",
          label: t("discard"),
          icon: <Undo2 size={13} />,
          danger: true,
          onSelect: () => void handleDiscardEntry(entry),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("addToGitignore"),
          icon: <EyeOff size={13} class="opacity-75" />,
          onSelect: async () => {
            try {
              const added = await ipc.addToGitignore(rp, entry.path);
              notify(
                added ? "success" : "info",
                added
                  ? `${t("addedToGitignore")}: ${entry.path}`
                  : `${t("alreadyInGitignore")}: ${entry.path}`
              );
              await refreshAllActiveRepo();
            } catch (err) {
              handleError(err);
            }
          },
        }
      );
    }

    if (!entry.untracked) {
      items.push(
        { kind: "separator" },
        {
          kind: "item",
          label: t("fileHistory"),
          icon: <History size={13} class="opacity-75" />,
          onSelect: () => openFileHistory(entry.path),
        },
        {
          kind: "item",
          label: t("blame"),
          icon: <FileSearch size={13} class="opacity-75" />,
          onSelect: () => setBlameTarget({ filePath: entry.path }),
        }
      );
    }

    items.push(
      { kind: "separator" },
      {
        kind: "item",
        label: t("revealInFinder"),
        icon: <FolderOpen size={13} class="opacity-75" />,
        onSelect: () => void ipc.revealInFileManager(rp, entry.path).catch(handleError),
      },
      {
        kind: "item",
        label: t("copyRelativePath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          void navigator.clipboard.writeText(entry.path);
          notify("info", `${t("copiedToClipboard")}: ${entry.path}`);
        },
      },
      {
        kind: "item",
        label: t("copyFullPath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          const full = joinFullPath(rp, entry.path);
          void navigator.clipboard.writeText(full);
          notify("info", `${t("copiedToClipboard")}: ${full}`);
        },
      }
    );

    return items;
  };

  const FileRow = (p: { entry: StatusEntry; staged: boolean }) => {
    const isMenuTarget = () =>
      fileMenu()?.entry.path === p.entry.path && fileMenu()?.staged === p.staged;
    return (
    <div
      class="group flex items-center gap-2 rounded-lg px-2 py-1 text-[12px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
      style={{
        background:
          selected()?.entry.path === p.entry.path && selected()?.staged === p.staged
            ? "var(--accent-soft)"
            : isMenuTarget()
            ? "var(--glass-pill-hover)"
            : undefined,
        "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
      }}
      onMouseDown={preventContextMenuSelection}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        setFileMenu({ entry: p.entry, staged: p.staged, x: e.clientX, y: e.clientY });
      }}
      onClick={() => {
        if (p.entry.conflicted) {
          setActiveConflictFile(p.entry.path);
          setActiveView("conflict");
          return;
        }
        setSelected({ entry: p.entry, staged: p.staged });
      }}
    >
      <span
        class="w-3.5 shrink-0 font-mono text-[10.5px] font-bold text-center"
        style={{ color: badgeColor(p.staged ? p.entry.indexStatus : p.entry.worktreeStatus) }}
      >
        {p.entry.conflicted ? "!" : p.staged ? p.entry.indexStatus : p.entry.worktreeStatus}
      </span>
      <span class="truncate flex-1" title={p.entry.path}>
        {p.entry.path}
      </span>
      <div class="hidden group-hover:flex items-center gap-0.5 shrink-0">
        <Show when={!p.staged && !p.entry.conflicted}>
          <button
            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            title="Stage"
            onClick={async (e) => {
              e.stopPropagation();
              const rp = activeRepoPath();
              if (!rp) return;
              await ipc.stageFiles(rp, [p.entry.path]).catch(handleError);
              await refreshAllActiveRepo();
            }}
          >
            <Plus size={12} />
          </button>
          <button
            class="rounded p-0.5 text-[var(--danger)] hover:bg-black/10 dark:hover:bg-white/10"
            title={t("discard")}
            onClick={(e) => {
              e.stopPropagation();
              void handleDiscardEntry(p.entry);
            }}
          >
            <Undo2 size={12} />
          </button>
        </Show>
        <Show when={p.staged}>
          <button
            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            title="Unstage"
            onClick={async (e) => {
              e.stopPropagation();
              const rp = activeRepoPath();
              if (!rp) return;
              await ipc.unstageFiles(rp, [p.entry.path]).catch(handleError);
              await refreshAllActiveRepo();
            }}
          >
            <Minus size={12} />
          </button>
        </Show>
      </div>
    </div>
    );
  };

  const totalCount = () => {
    const s = repoStatus();
    if (!s) return 0;
    return s.staged.length + s.unstaged.length + s.untracked.length + s.conflicted.length;
  };

  return (
    <div ref={containerRef} class="flex h-full overflow-hidden">
      {/* Left: File lists + Commit composer */}
      <div
        ref={leftColRef}
        class="flex shrink-0 flex-col overflow-hidden"
        style={{
          width: `${layout.changesLeftWidth}px`,
          "max-width": "60%",
        }}
      >
        <div class="glass-content flex flex-1 min-h-[120px] flex-col overflow-hidden rounded-xl p-2">
          <div
            class="flex-1 overflow-y-auto space-y-3"
            onScroll={() => {
              if (fileMenu()) setFileMenu(null);
            }}
          >
            <Show when={totalCount() === 0}>
              <div class="flex h-full flex-col items-center justify-center gap-2 text-center text-[12px] text-[var(--text-muted)]">
                <Check size={24} style={{ color: "var(--success)" }} />
                <span>{t("noChanges")}</span>
              </div>
            </Show>

            {/* Conflicted */}
            <Show when={(repoStatus()?.conflicted.length ?? 0) > 0}>
              <div>
                <div class="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold" style={{ color: "var(--danger)" }}>
                  <span class="flex items-center gap-1">
                    <AlertTriangle size={12} />
                    {t("conflicted")} ({repoStatus()?.conflicted.length})
                  </span>
                </div>
                <For each={repoStatus()?.conflicted}>
                  {(entry) => <FileRow entry={entry} staged={false} />}
                </For>
              </div>
            </Show>

            {/* Staged */}
            <Show when={(repoStatus()?.staged.length ?? 0) > 0}>
              <div>
                <div class="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                  <span>
                    {t("staged")} ({repoStatus()?.staged.length})
                  </span>
                  <button
                    class="text-[10.5px] text-[var(--accent)] hover:underline cursor-pointer"
                    onClick={async () => {
                      const rp = activeRepoPath();
                      if (!rp) return;
                      await ipc.unstageAll(rp).catch(handleError);
                      await refreshAllActiveRepo();
                    }}
                  >
                    {t("unstageAll")}
                  </button>
                </div>
                <For each={repoStatus()?.staged}>
                  {(entry) => <FileRow entry={entry} staged={true} />}
                </For>
              </div>
            </Show>

            {/* Unstaged & Untracked */}
            <Show when={(repoStatus()?.unstaged.length ?? 0) + (repoStatus()?.untracked.length ?? 0) > 0}>
              <div>
                <div class="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                  <span>
                    {t("unstaged")} ({(repoStatus()?.unstaged.length ?? 0) + (repoStatus()?.untracked.length ?? 0)})
                  </span>
                  <button
                    class="text-[10.5px] text-[var(--accent)] hover:underline cursor-pointer"
                    onClick={async () => {
                      const rp = activeRepoPath();
                      if (!rp) return;
                      await ipc.stageAll(rp).catch(handleError);
                      await refreshAllActiveRepo();
                    }}
                  >
                    {t("stageAll")}
                  </button>
                </div>
                <For each={repoStatus()?.unstaged}>
                  {(entry) => <FileRow entry={entry} staged={false} />}
                </For>
                <For each={repoStatus()?.untracked}>
                  {(entry) => <FileRow entry={entry} staged={false} />}
                </For>
              </div>
            </Show>
          </div>
        </div>

        <ResizeHandle
          orientation="horizontal"
          variant="gap"
          title={t("resizeHeightHint")}
          onDragStart={() => {
            startComposerHeight = layout.changesComposerHeight;
          }}
          onDrag={(dy) => {
            updateLayout("changesComposerHeight", clampComposerHeight(startComposerHeight - dy));
          }}
          onDragEnd={persistLayout}
          onStep={(step) => {
            updateLayout(
              "changesComposerHeight",
              clampComposerHeight(layout.changesComposerHeight - step),
              true
            );
          }}
          onReset={() => resetLayoutKey("changesComposerHeight")}
        />

        {/* Commit Composer */}
        <div
          class="glass-content flex shrink-0 flex-col gap-2 overflow-hidden rounded-xl p-2.5"
          style={{
            height: `${layout.changesComposerHeight}px`,
            "max-height": "68%",
          }}
        >
          <input
            class="glass-input w-full shrink-0 text-[12px]"
            placeholder={t("commitSummary")}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            autocorrect="off"
            value={summary()}
            onInput={(e) => setSummary(e.currentTarget.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void handleCommit();
            }}
          />
          <textarea
            class="glass-input w-full flex-1 min-h-[48px] resize-none text-[12px]"
            placeholder={t("commitBody")}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            autocorrect="off"
            value={body()}
            onInput={(e) => setBody(e.currentTarget.value)}
          />
          <div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
            <label class="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={amend()}
                onChange={(e) => void handleAmendToggle(e.currentTarget.checked)}
              />
              {t("amend")}
            </label>
            <label class="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={signOff()}
                onChange={(e) => setSignOff(e.currentTarget.checked)}
              />
              {t("signOff")}
            </label>
            <label class="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={noVerify()}
                onChange={(e) => setNoVerify(e.currentTarget.checked)}
              />
              {t("noVerify")}
            </label>
          </div>
          <button
            class="glass-btn glass-btn-primary w-full shrink-0 py-1.5 font-medium"
            disabled={committing() || !summary().trim() || ((repoStatus()?.staged.length ?? 0) === 0 && !amend())}
            onClick={() => void handleCommit()}
            ref={attachSheen}
          >
            {t("commit")} {amend() ? "(Amend)" : ""}
          </button>
        </div>
      </div>

      <ResizeHandle
        orientation="vertical"
        variant="gap"
        title={t("resizeWidthHint")}
        onDragStart={() => {
          startLeftWidth = layout.changesLeftWidth;
        }}
        onDrag={(dx) => {
          updateLayout("changesLeftWidth", clampLeftWidth(startLeftWidth + dx));
        }}
        onDragEnd={persistLayout}
        onStep={(step) => {
          updateLayout("changesLeftWidth", clampLeftWidth(layout.changesLeftWidth + step), true);
        }}
        onReset={() => resetLayoutKey("changesLeftWidth")}
      />

      {/* Right: Hunk Diff */}
      <div class="min-w-0 flex-1">
        <HunkDiffViewer
          diff={diff()}
          interactive={!!selected() && !selected()?.entry.untracked}
          staged={selected()?.staged}
          onHunkAction={(h, l, act) => void handleHunkAction(h, l, act)}
        />
      </div>

      <ContextMenu
        open={fileMenu() !== null}
        x={fileMenu()?.x ?? 0}
        y={fileMenu()?.y ?? 0}
        header={
          fileMenu()
            ? {
                badge: fileMenu()!.entry.conflicted
                  ? "!"
                  : fileMenu()!.staged
                  ? fileMenu()!.entry.indexStatus
                  : fileMenu()!.entry.worktreeStatus,
                badgeColor: badgeColor(
                  fileMenu()!.staged
                    ? fileMenu()!.entry.indexStatus
                    : fileMenu()!.entry.worktreeStatus
                ),
                title: fileMenu()!.entry.path.split(/[\\/]/).pop() || fileMenu()!.entry.path,
              }
            : undefined
        }
        items={buildFileMenuItems()}
        onClose={() => setFileMenu(null)}
      />
    </div>
  );
}

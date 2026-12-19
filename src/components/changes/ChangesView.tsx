import { createEffect, createSignal, For, on, Show } from "solid-js";
import { AlertTriangle, Check, Minus, Plus, Undo2 } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import type { ParsedDiff, StatusEntry } from "@/lib/types";
import {
  activeRepoPath,
  attachSheen,
  handleError,
  notify,
  prefs,
  refreshAllActiveRepo,
  repoStatus,
  setActiveConflictFile,
  setActiveView,
  t,
} from "@/stores/appStore";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";

export function ChangesView() {
  const [selected, setSelected] = createSignal<{ entry: StatusEntry; staged: boolean } | null>(null);
  const [diff, setDiff] = createSignal<ParsedDiff | null>(null);
  const [summary, setSummary] = createSignal("");
  const [body, setBody] = createSignal("");
  const [amend, setAmend] = createSignal(false);
  const [signOff, setSignOff] = createSignal(false);
  const [noVerify, setNoVerify] = createSignal(false);
  const [committing, setCommitting] = createSignal(false);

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

  const FileRow = (p: { entry: StatusEntry; staged: boolean }) => (
    <div
      class="group flex items-center gap-2 rounded-lg px-2 py-1 text-[12px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
      style={{
        background:
          selected()?.entry.path === p.entry.path && selected()?.staged === p.staged
            ? "var(--accent-soft)"
            : undefined,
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
            onClick={async (e) => {
              e.stopPropagation();
              const rp = activeRepoPath();
              if (!rp) return;
              if (!confirm(`Discard changes in ${p.entry.path}?`)) return;
              await ipc
                .discardFiles(
                  rp,
                  p.entry.untracked ? [] : [p.entry.path],
                  p.entry.untracked ? [p.entry.path] : []
                )
                .catch(handleError);
              await refreshAllActiveRepo();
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

  const totalCount = () => {
    const s = repoStatus();
    if (!s) return 0;
    return s.staged.length + s.unstaged.length + s.untracked.length + s.conflicted.length;
  };

  return (
    <div class="flex h-full gap-2 overflow-hidden">
      {/* Left: File lists + Commit composer */}
      <div class="flex w-[320px] shrink-0 flex-col gap-2 overflow-hidden">
        <div class="glass-content flex flex-1 flex-col overflow-hidden rounded-xl p-2">
          <div class="flex-1 overflow-y-auto space-y-3">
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

        {/* Commit Composer */}
        <div class="glass-content flex shrink-0 flex-col gap-2 rounded-xl p-2.5">
          <input
            class="glass-input w-full text-[12px]"
            placeholder={t("commitSummary")}
            value={summary()}
            onInput={(e) => setSummary(e.currentTarget.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void handleCommit();
            }}
          />
          <textarea
            class="glass-input w-full resize-none text-[12px]"
            rows={3}
            placeholder={t("commitBody")}
            value={body()}
            onInput={(e) => setBody(e.currentTarget.value)}
          />
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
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
            class="glass-btn glass-btn-primary w-full py-1.5 font-medium"
            disabled={committing() || !summary().trim() || ((repoStatus()?.staged.length ?? 0) === 0 && !amend())}
            onClick={() => void handleCommit()}
            ref={attachSheen}
          >
            {t("commit")} {amend() ? "(Amend)" : ""}
          </button>
        </div>
      </div>

      {/* Right: Hunk Diff */}
      <div class="min-w-0 flex-1">
        <HunkDiffViewer
          diff={diff()}
          interactive={!!selected() && !selected()?.entry.untracked}
          staged={selected()?.staged}
          onHunkAction={(h, l, act) => void handleHunkAction(h, l, act)}
        />
      </div>
    </div>
  );
}

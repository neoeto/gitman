import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, ExternalLink, Trash2 } from "lucide-solid";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { keymap } from "@codemirror/view";
import { ipc } from "@/lib/ipc";
import { loadLanguageExtension } from "@/lib/langLoader";
import type { ConflictContent } from "@/lib/types";
import {
  activeConflictFile,
  activeRepoPath,
  handleError,
  notify,
  prefs,
  refreshAllActiveRepo,
  repoStatus,
  setActiveConflictFile,
  setActiveView,
  t,
} from "@/stores/appStore";

interface ConflictBlock {
  startLine: number;
  endLine: number;
  ours: string;
  base: string | null;
  theirs: string;
  raw: string;
}

function parseConflictBlocks(text: string): ConflictBlock[] {
  const lines = text.split("\n");
  const blocks: ConflictBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].startsWith("<<<<<<<")) {
      const start = i;
      const ours: string[] = [];
      const base: string[] = [];
      const theirs: string[] = [];
      let section: "ours" | "base" | "theirs" = "ours";
      let hasBase = false;
      i++;
      while (i < lines.length && !lines[i].startsWith(">>>>>>>")) {
        if (lines[i].startsWith("|||||||")) {
          section = "base";
          hasBase = true;
        } else if (lines[i].startsWith("=======")) {
          section = "theirs";
        } else if (section === "ours") {
          ours.push(lines[i]);
        } else if (section === "base") {
          base.push(lines[i]);
        } else {
          theirs.push(lines[i]);
        }
        i++;
      }
      const end = Math.min(i, lines.length - 1);
      blocks.push({
        startLine: start,
        endLine: end,
        ours: ours.join("\n"),
        base: hasBase ? base.join("\n") : null,
        theirs: theirs.join("\n"),
        raw: lines.slice(start, end + 1).join("\n"),
      });
    }
    i++;
  }
  return blocks;
}

export function ConflictView() {
  const [content, setContent] = createSignal<ConflictContent | null>(null);
  const [resultText, setResultText] = createSignal("");
  const [activeBlockIdx, setActiveBlockIdx] = createSignal(0);
  let editorHost: HTMLDivElement | undefined;
  let cmView: EditorView | undefined;
  let syncingFromEditor = false;

  const conflictFiles = createMemo(() => repoStatus()?.conflicted ?? []);
  const blocks = createMemo(() => parseConflictBlocks(resultText()));

  const loadFile = async (path: string) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const c = await ipc.getConflictContent(p, path);
      setContent(c);
      setResultText(c.working || c.ours || c.theirs || "");
      setActiveBlockIdx(0);
      await mountEditor(path, c.working || c.ours || c.theirs || "");
    } catch (err) {
      handleError(err);
    }
  };

  const mountEditor = async (filePath: string, initial: string) => {
    cmView?.destroy();
    cmView = undefined;
    if (!editorHost) return;
    const langExt = await loadLanguageExtension(filePath);
    const extensions = [
      lineNumbers(),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          syncingFromEditor = true;
          setResultText(u.state.doc.toString());
          syncingFromEditor = false;
        }
      }),
      EditorView.theme({
        "&": {
          height: "100%",
          fontSize: `${prefs().fontSize}px`,
          backgroundColor: "transparent",
          color: "var(--text-primary)",
        },
        ".cm-scroller": {
          fontFamily: "'SF Mono', 'Cascadia Mono', ui-monospace, Menlo, monospace",
        },
        ".cm-gutters": {
          backgroundColor: "transparent",
          borderRight: "1px solid var(--divider)",
          color: "var(--text-muted)",
        },
      }),
    ];
    if (langExt) extensions.push(langExt);

    cmView = new EditorView({
      state: EditorState.create({ doc: initial, extensions }),
      parent: editorHost,
    });
  };

  const replaceDoc = (next: string) => {
    setResultText(next);
    if (cmView && !syncingFromEditor) {
      cmView.dispatch({
        changes: { from: 0, to: cmView.state.doc.length, insert: next },
      });
    }
  };

  onCleanup(() => cmView?.destroy());

  createEffect(() => {
    const f = activeConflictFile() || conflictFiles()[0]?.path;
    if (f) {
      if (!activeConflictFile()) setActiveConflictFile(f);
      void loadFile(f);
    }
  });

  const applyBlockChoice = (
    idx: number,
    choice: "ours" | "theirs" | "both-ot" | "both-to" | "base"
  ) => {
    const list = blocks();
    const blk = list[idx];
    if (!blk) return;
    const replacement =
      choice === "ours"
        ? blk.ours
        : choice === "theirs"
        ? blk.theirs
        : choice === "base"
        ? blk.base ?? content()?.base ?? ""
        : choice === "both-ot"
        ? `${blk.ours}\n${blk.theirs}`
        : `${blk.theirs}\n${blk.ours}`;

    const lines = resultText().split("\n");
    const next = [
      ...lines.slice(0, blk.startLine),
      ...replacement.split("\n"),
      ...lines.slice(blk.endLine + 1),
    ].join("\n");
    replaceDoc(next);
  };

  const resolveAll = (choice: "ours" | "theirs") => {
    let cur = resultText();
    let list = parseConflictBlocks(cur);
    // Replace from bottom to top to preserve line indices
    for (let i = list.length - 1; i >= 0; i--) {
      const blk = list[i];
      const lines = cur.split("\n");
      const rep = choice === "ours" ? blk.ours : blk.theirs;
      cur = [
        ...lines.slice(0, blk.startLine),
        ...rep.split("\n"),
        ...lines.slice(blk.endLine + 1),
      ].join("\n");
    }
    replaceDoc(cur);
  };

  const markResolved = async (deleteFile = false) => {
    const p = activeRepoPath();
    const f = activeConflictFile();
    if (!p || !f) return;
    if (!deleteFile && blocks().length > 0) {
      if (!confirm(`${blocks().length} conflict marker(s) still remain. Mark resolved anyway?`)) {
        return;
      }
    }
    try {
      await ipc.resolveConflict(p, f, deleteFile ? null : resultText(), deleteFile);
      notify("success", `Resolved ${f}`);
      await refreshAllActiveRepo();
      const remaining = repoStatus()?.conflicted ?? [];
      if (remaining.length > 0) {
        setActiveConflictFile(remaining[0].path);
      } else {
        setActiveConflictFile(null);
        setContent(null);
        setActiveView("changes");
      }
    } catch (err) {
      handleError(err);
    }
  };

  const jumpToBlock = (idx: number) => {
    const list = blocks();
    if (list.length === 0) return;
    const clamped = (idx + list.length) % list.length;
    setActiveBlockIdx(clamped);
    if (cmView) {
      const lineObj = cmView.state.doc.line(Math.min(list[clamped].startLine + 1, cmView.state.doc.lines));
      cmView.dispatch({ selection: { anchor: lineObj.from }, scrollIntoView: true });
    }
  };

  return (
    <div class="flex h-full gap-2 overflow-hidden">
      {/* Left: Conflicted file list */}
      <div class="glass-content flex w-[250px] shrink-0 flex-col overflow-hidden rounded-xl p-2">
        <div class="mb-2 flex items-center gap-1.5 px-1 text-[12px] font-semibold" style={{ color: "var(--danger)" }}>
          <AlertTriangle size={14} />
          <span>
            {t("conflicts")} ({conflictFiles().length})
          </span>
        </div>
        <div class="flex-1 overflow-y-auto space-y-1">
          <For each={conflictFiles()}>
            {(f) => (
              <div
                class="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                style={{
                  background: activeConflictFile() === f.path ? "var(--danger-soft)" : undefined,
                }}
                onClick={() => setActiveConflictFile(f.path)}
              >
                <span class="rounded px-1 font-mono text-[10px] font-bold" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
                  {f.conflictCode || "UU"}
                </span>
                <span class="truncate flex-1" title={f.path}>
                  {f.path}
                </span>
              </div>
            )}
          </For>
        </div>
      </div>

      {/* Right: 3-Way Merge Editor */}
      <div class="glass-content flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl">
        <Show
          when={content()}
          fallback={
            <div class="flex flex-1 flex-col items-center justify-center gap-2 text-[var(--text-muted)]">
              <CheckCircle2 size={28} style={{ color: "var(--success)" }} />
              <span>No active conflicts</span>
            </div>
          }
        >
          {(c) => (
            <>
              {/* Toolbar */}
              <div class="flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3 text-[12px]" style={{ "border-color": "var(--divider)" }}>
                <div class="flex min-w-0 items-center gap-2">
                  <span class="font-mono font-semibold truncate">{c().path}</span>
                  <span class="rounded px-1.5 py-0.5 font-mono text-[10.5px]" style={{ background: "var(--warning-soft)", color: "var(--warning)" }}>
                    {c().conflictCode}
                  </span>
                  <span class="rounded-full px-2 py-0.5 text-[10.5px] font-semibold" style={{ background: blocks().length > 0 ? "var(--danger-soft)" : "var(--success-soft)", color: blocks().length > 0 ? "var(--danger)" : "var(--success)" }}>
                    {blocks().length} markers
                  </span>
                </div>

                <div class="flex items-center gap-1 shrink-0">
                  <button class="glass-btn !py-0.5 !px-1.5" onClick={() => jumpToBlock(activeBlockIdx() - 1)} title="Previous conflict">
                    <ChevronUp size={13} />
                  </button>
                  <button class="glass-btn !py-0.5 !px-1.5" onClick={() => jumpToBlock(activeBlockIdx() + 1)} title="Next conflict">
                    <ChevronDown size={13} />
                  </button>
                  <button class="glass-btn !py-0.5 !px-2 text-[11px]" onClick={() => resolveAll("ours")}>
                    All Ours
                  </button>
                  <button class="glass-btn !py-0.5 !px-2 text-[11px]" onClick={() => resolveAll("theirs")}>
                    All Theirs
                  </button>
                  <button
                    class="glass-btn !py-0.5 !px-2 text-[11px]"
                    title="Open external git mergetool"
                    onClick={() => {
                      const p = activeRepoPath();
                      if (p) void ipc.openExternalMergetool(p, c().path).catch(handleError);
                    }}
                  >
                    <ExternalLink size={11} />
                  </button>
                  <Show when={c().conflictCode.includes("D")}>
                    <button class="glass-btn glass-btn-danger !py-0.5 !px-2 text-[11px]" onClick={() => void markResolved(true)}>
                      <Trash2 size={11} />
                      <span>Delete</span>
                    </button>
                  </Show>
                  <button class="glass-btn glass-btn-primary !py-0.5 !px-2.5 text-[11.5px]" onClick={() => void markResolved(false)}>
                    {t("markResolved")}
                  </button>
                </div>
              </div>

              {/* Top 3-Way Stage Previews (Ours | Base | Theirs) */}
              <div class="grid h-[38%] shrink-0 grid-cols-3 divide-x border-b overflow-hidden" style={{ "border-color": "var(--divider)" }}>
                <div class="flex flex-col overflow-hidden">
                  <div class="flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                    <span>OURS (Current)</span>
                    <Show when={c().hasOurs}>
                      <button class="underline text-[10.5px] cursor-pointer" onClick={() => replaceDoc(c().ours)}>
                        Use Whole
                      </button>
                    </Show>
                  </div>
                  <pre class="flex-1 overflow-auto p-2 font-mono text-[11px] select-text">
                    {c().hasOurs ? c().ours : "(deleted / missing)"}
                  </pre>
                </div>
                <div class="flex flex-col overflow-hidden">
                  <div class="flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold" style={{ background: "var(--glass-pill-bg)", color: "var(--text-secondary)" }}>
                    <span>BASE (Ancestor)</span>
                    <Show when={c().hasBase}>
                      <button class="underline text-[10.5px] cursor-pointer" onClick={() => replaceDoc(c().base)}>
                        Use Whole
                      </button>
                    </Show>
                  </div>
                  <pre class="flex-1 overflow-auto p-2 font-mono text-[11px] opacity-85 select-text">
                    {c().hasBase ? c().base : "(no common base)"}
                  </pre>
                </div>
                <div class="flex flex-col overflow-hidden">
                  <div class="flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold" style={{ background: "var(--purple-soft)", color: "var(--purple)" }}>
                    <span>THEIRS (Incoming)</span>
                    <Show when={c().hasTheirs}>
                      <button class="underline text-[10.5px] cursor-pointer" onClick={() => replaceDoc(c().theirs)}>
                        Use Whole
                      </button>
                    </Show>
                  </div>
                  <pre class="flex-1 overflow-auto p-2 font-mono text-[11px] select-text">
                    {c().hasTheirs ? c().theirs : "(deleted / missing)"}
                  </pre>
                </div>
              </div>

              {/* Per-hunk Quick Picker Bar */}
              <Show when={blocks().length > 0}>
                <div class="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-3 py-1.5 text-[11px]" style={{ "border-color": "var(--divider)", background: "var(--diff-hunk-bg)" }}>
                  <span class="font-semibold text-[var(--text-secondary)]">
                    Hunk #{activeBlockIdx() + 1}:
                  </span>
                  <button class="glass-btn !py-0.5 !px-2 text-[10.5px]" onClick={() => applyBlockChoice(activeBlockIdx(), "ours")}>
                    {t("acceptOurs")}
                  </button>
                  <button class="glass-btn !py-0.5 !px-2 text-[10.5px]" onClick={() => applyBlockChoice(activeBlockIdx(), "theirs")}>
                    {t("acceptTheirs")}
                  </button>
                  <button class="glass-btn !py-0.5 !px-2 text-[10.5px]" onClick={() => applyBlockChoice(activeBlockIdx(), "both-ot")}>
                    {t("acceptBoth")} (O→T)
                  </button>
                  <button class="glass-btn !py-0.5 !px-2 text-[10.5px]" onClick={() => applyBlockChoice(activeBlockIdx(), "both-to")}>
                    {t("acceptBoth")} (T→O)
                  </button>
                  <Show when={blocks()[activeBlockIdx()]?.base !== null || c().hasBase}>
                    <button class="glass-btn !py-0.5 !px-2 text-[10.5px]" onClick={() => applyBlockChoice(activeBlockIdx(), "base")}>
                      {t("acceptBase")}
                    </button>
                  </Show>
                </div>
              </Show>

              {/* Editable Result Pane (CodeMirror 6) */}
              <div class="relative flex-1 overflow-hidden">
                <div ref={editorHost} class="h-full w-full" />
              </div>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}

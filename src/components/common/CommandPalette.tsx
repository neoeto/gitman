import { createMemo, createSignal, For, Show } from "solid-js";
import { Command, FolderGit2, Layers, RefreshCw, Settings, Sparkles } from "lucide-solid";
import {
  activeRepoPath,
  fetchActiveRepo,
  notify,
  openCommitCompare,
  openPathAsTab,
  paletteOpen,
  pullActiveRepo,
  pushActiveRepo,
  refreshAllActiveRepo,
  repos,
  setActiveView,
  setAddWtModalOpen,
  setCloneModalOpen,
  setPaletteOpen,
  setRemotesModal,
  setSettingsOpen,
  t,
  updatePrefs,
} from "@/stores/appStore";
import { resetAllLayout } from "@/stores/layoutStore";
import { SYNC_SHORTCUTS } from "@/components/common/repoContextItems";

interface PaletteAction {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  run: () => void;
}

export function CommandPalette() {
  const [query, setQuery] = createSignal("");

  const actions = createMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      { id: "v-changes", label: "View: Changes & Commit", group: "View", run: () => setActiveView("changes") },
      { id: "v-history", label: "View: History & Commit Graph", group: "View", run: () => setActiveView("history") },
      { id: "v-files", label: "View: Repository Files & Browser", group: "View", run: () => setActiveView("files") },
      { id: "v-worktrees", label: "View: Worktrees Manager", group: "View", run: () => setActiveView("worktrees") },
      { id: "v-reflog", label: "View: Reflog & Recovery", group: "View", run: () => setActiveView("reflog") },
      { id: "a-clone", label: `Repo: ${t("cloneFromUrl")}`, group: "Action", run: () => setCloneModalOpen(true) },
      { id: "a-wt", label: "Worktree: Create New Worktree", group: "Action", run: () => setAddWtModalOpen(true) },
      ...(activeRepoPath()
        ? [
            {
              id: "a-pull",
              label: `Git: ${t("pull")}`,
              group: "Sync",
              shortcut: SYNC_SHORTCUTS.pull,
              run: () => void pullActiveRepo(),
            },
            {
              id: "a-fetch",
              label: `Git: ${t("fetch")}`,
              group: "Sync",
              shortcut: SYNC_SHORTCUTS.fetch,
              run: () => void fetchActiveRepo(),
            },
            {
              id: "a-push",
              label: `Git: ${t("push")}`,
              group: "Sync",
              shortcut: SYNC_SHORTCUTS.push,
              run: () => void pushActiveRepo(),
            },
            {
              id: "a-refresh",
              label: `Git: ${t("refresh")}`,
              group: "Sync",
              shortcut: SYNC_SHORTCUTS.refresh,
              run: () => void refreshAllActiveRepo(),
            },
            {
              id: "a-compare-commits",
              label: `History: ${t("compareCommits")}`,
              group: "Action",
              run: () => openCommitCompare(),
            },
            {
              id: "a-remotes",
              label: `Remotes: ${t("manageRemotes")}`,
              group: "Action",
              run: () => setRemotesModal({ mode: "manage" }),
            },
            {
              id: "a-remote-add",
              label: `Remotes: ${t("addRemote")}`,
              group: "Action",
              run: () => setRemotesModal({ mode: "add" }),
            },
          ]
        : []),
      { id: "a-glass-liquid", label: "Glass Mode: Liquid Glass", group: "Appearance", run: () => void updatePrefs({ glassMode: "liquid" }) },
      { id: "a-glass-frosted", label: "Glass Mode: Frosted Glass", group: "Appearance", run: () => void updatePrefs({ glassMode: "frosted" }) },
      { id: "a-glass-solid", label: "Glass Mode: Solid (Performance)", group: "Appearance", run: () => void updatePrefs({ glassMode: "solid" }) },
      {
        id: "a-reset-layout",
        label: "Layout: Reset All Panel Sizes",
        group: "Appearance",
        run: () => {
          resetAllLayout();
          notify("info", t("layoutResetDone"));
        },
      },
      { id: "a-settings", label: "Open Settings", group: "App", run: () => setSettingsOpen(true) },
    ];
    for (const r of repos()) {
      base.push({
        id: `repo-${r.id}`,
        label: `Open Repo: ${r.name} (${r.path})`,
        group: "Repo",
        run: () => void openPathAsTab(r.path),
      });
    }
    const q = query().trim().toLowerCase();
    return q ? base.filter((a) => a.label.toLowerCase().includes(q)) : base;
  });

  return (
    <Show when={paletteOpen()}>
      <div
        class="modal-backdrop fixed inset-0 z-50 flex items-start justify-center bg-black/28 pt-[14vh]"
        onClick={() => setPaletteOpen(false)}
      >
        <div
          class="modal-card glass-float glass-refract-rim w-full max-w-lg rounded-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div class="flex items-center gap-2 border-b px-3.5 py-2.5" style={{ "border-color": "var(--divider)" }}>
            <Command size={15} class="opacity-60" />
            <input
              class="flex-1 bg-transparent outline-none text-[13.5px]"
              placeholder="Type a command or repository name..."
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              autocorrect="off"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              autofocus
            />
          </div>
          <div class="max-h-72 overflow-y-auto p-1.5">
            <For each={actions()}>
              {(act) => (
                <button
                  class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[12.5px] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  onClick={() => {
                    act.run();
                    setPaletteOpen(false);
                    setQuery("");
                  }}
                >
                  <Show when={act.group === "Repo"}>
                    <FolderGit2 size={13} class="opacity-70" />
                  </Show>
                  <Show when={act.group === "Appearance"}>
                    <Sparkles size={13} style={{ color: "var(--accent)" }} />
                  </Show>
                  <Show when={act.group === "Sync"}>
                    <RefreshCw size={13} style={{ color: "var(--accent)" }} />
                  </Show>
                  <Show when={act.group === "Action"}>
                    <Layers size={13} style={{ color: "var(--purple)" }} />
                  </Show>
                  <Show when={act.group === "App" || act.group === "View"}>
                    <Settings size={13} class="opacity-65" />
                  </Show>
                  <span class="truncate flex-1">{act.label}</span>
                  <Show when={act.shortcut}>
                    <span class="font-mono text-[10.5px] opacity-60">{act.shortcut}</span>
                  </Show>
                  <span class="text-[10.5px] opacity-50">{act.group}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
    </Show>
  );
}

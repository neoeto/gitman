import { createMemo, createSignal, For, Show } from "solid-js";
import { Command, FolderGit2, Layers, RefreshCw, Settings, Sparkles, Star } from "lucide-solid";
import {
  activeRepoPath,
  createRepoGroup,
  fetchActiveRepo,
  groups,
  notify,
  openCommitCompare,
  openCompareWithRemote,
  openPathAsTab,
  openScanModal,
  paletteOpen,
  pullActiveRepo,
  pushActiveRepo,
  refreshAllActiveRepo,
  refreshRepoSummaries,
  repos,
  repoSummaries,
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
import { GROUP_COLOR_OPTIONS, resolveGroupColor } from "@/lib/repoGroups";
import { promptDialog } from "@/stores/dialogStore";

interface PaletteAction {
  id: string;
  label: string;
  searchText?: string;
  group: string;
  badge?: string;
  badgeColor?: string;
  favorite?: boolean;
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
      { id: "a-scan-import", label: `Repo: ${t("scanFolderImport")}`, group: "Action", run: () => openScanModal(null) },
      {
        id: "a-new-group",
        label: `Repo: ${t("newGroup")}`,
        group: "Action",
        run: () => {
          void (async () => {
            const name = await promptDialog({
              title: t("newGroupTitle"),
              label: t("groupNameLabel"),
              placeholder: t("groupNamePlaceholder"),
              confirmLabel: t("createGroup"),
            });
            if (!name?.trim()) return;
            const color = GROUP_COLOR_OPTIONS[groups().length % GROUP_COLOR_OPTIONS.length].id;
            const created = await createRepoGroup(name.trim(), color);
            if (created) notify("success", `${t("groupCreated")}: ${created.name}`);
          })();
        },
      },
      {
        id: "a-refresh-repo-statuses",
        label: `Repo: ${t("refreshAllRepoStatuses")}`,
        group: "Sync",
        run: () => void refreshRepoSummaries(),
      },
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
              id: "a-compare-remote",
              label: `History: ${t("compareWithRemote")}`,
              group: "Sync",
              run: () => openCompareWithRemote(),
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
    const gMap = new Map(groups().map((g) => [g.id, g]));
    const sums = repoSummaries();
    const orderedRepos = [...repos()].sort((a, b) => Number(b.favorite) - Number(a.favorite));
    for (const r of orderedRepos) {
      const grp = r.groupId ? gMap.get(r.groupId) : undefined;
      const sum = sums[r.path];
      const branchPart = sum?.branch ? ` [${sum.branch}]` : "";
      base.push({
        id: `repo-${r.id}`,
        label: `Open Repo: ${r.name}${branchPart} (${r.path})`,
        searchText: `${r.name} ${r.path} ${grp?.name ?? ""} ${sum?.branch ?? ""}`,
        group: "Repo",
        badge: grp?.name,
        badgeColor: resolveGroupColor(grp?.color),
        favorite: r.favorite,
        run: () => void openPathAsTab(r.path),
      });
    }
    const q = query().trim().toLowerCase();
    return q
      ? base.filter(
          (a) =>
            a.label.toLowerCase().includes(q) ||
            (a.searchText && a.searchText.toLowerCase().includes(q))
        )
      : base;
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
                  <Show when={act.favorite}>
                    <Star size={11} style={{ color: "var(--warning)" }} fill="currentColor" />
                  </Show>
                  <Show when={act.badge}>
                    <span
                      class="inline-flex items-center gap-1 rounded-full px-1.5 py-[1px] text-[10px]"
                      style={{ background: "var(--glass-pill-bg)" }}
                    >
                      <Show when={act.badgeColor}>
                        <span
                          class="repo-group-dot"
                          style={{ background: act.badgeColor, width: "6px", height: "6px" }}
                        />
                      </Show>
                      <span>{act.badge}</span>
                    </span>
                  </Show>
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

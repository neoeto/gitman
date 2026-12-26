import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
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
  toggleTerminal,
  updatePrefs,
} from "@/stores/appStore";
import { resetAllLayout } from "@/stores/layoutStore";
import { SYNC_SHORTCUTS } from "@/components/common/repoContextItems";
import { GROUP_COLOR_OPTIONS, resolveGroupColor } from "@/lib/repoGroups";
import { promptDialog } from "@/stores/dialogStore";

type PaletteGroupKind = "View" | "Action" | "Sync" | "Appearance" | "App" | "Repo";

interface PaletteAction {
  id: string;
  label: string;
  searchText?: string;
  group: PaletteGroupKind;
  badge?: string;
  badgeColor?: string;
  favorite?: boolean;
  shortcut?: string;
  run: () => void;
}

export function CommandPalette() {
  let searchInputRef: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal("");

  createEffect(() => {
    if (!paletteOpen()) return;
    requestAnimationFrame(() => searchInputRef?.focus());
  });

  const groupLabel = (group: PaletteGroupKind) => {
    switch (group) {
      case "View":
        return t("cmdGroupView");
      case "Action":
        return t("cmdGroupAction");
      case "Sync":
        return t("cmdGroupSync");
      case "Appearance":
        return t("cmdGroupAppearance");
      case "App":
        return t("cmdGroupApp");
      case "Repo":
        return t("cmdGroupRepo");
    }
  };

  const actions = createMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      { id: "v-changes", label: t("cmdViewChanges"), group: "View", run: () => setActiveView("changes") },
      { id: "v-history", label: t("cmdViewHistory"), group: "View", run: () => setActiveView("history") },
      { id: "v-files", label: t("cmdViewFiles"), group: "View", run: () => setActiveView("files") },
      { id: "v-worktrees", label: t("cmdViewWorktrees"), group: "View", run: () => setActiveView("worktrees") },
      { id: "v-reflog", label: t("cmdViewReflog"), group: "View", run: () => setActiveView("reflog") },
      { id: "a-clone", label: `${t("cmdGroupRepo")}: ${t("cloneFromUrl")}`, group: "Action", run: () => setCloneModalOpen(true) },
      { id: "a-scan-import", label: `${t("cmdGroupRepo")}: ${t("scanFolderImport")}`, group: "Action", run: () => openScanModal(null) },
      {
        id: "a-new-group",
        label: `${t("cmdGroupRepo")}: ${t("newGroup")}`,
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
        label: `${t("cmdGroupRepo")}: ${t("refreshAllRepoStatuses")}`,
        group: "Sync",
        run: () => void refreshRepoSummaries(),
      },
      { id: "a-wt", label: t("cmdAddWorktree"), group: "Action", run: () => setAddWtModalOpen(true) },
      ...(activeRepoPath()
        ? [
            {
              id: "a-pull",
              label: `Git: ${t("pull")}`,
              group: "Sync" as const,
              shortcut: SYNC_SHORTCUTS.pull,
              run: () => void pullActiveRepo(),
            },
            {
              id: "a-fetch",
              label: `Git: ${t("fetch")}`,
              group: "Sync" as const,
              shortcut: SYNC_SHORTCUTS.fetch,
              run: () => void fetchActiveRepo(),
            },
            {
              id: "a-push",
              label: `Git: ${t("push")}`,
              group: "Sync" as const,
              shortcut: SYNC_SHORTCUTS.push,
              run: () => void pushActiveRepo(),
            },
            {
              id: "a-refresh",
              label: `Git: ${t("refresh")}`,
              group: "Sync" as const,
              shortcut: SYNC_SHORTCUTS.refresh,
              run: () => void refreshAllActiveRepo(),
            },
            {
              id: "a-compare-remote",
              label: `${t("history")}: ${t("compareWithRemote")}`,
              group: "Sync" as const,
              run: () => openCompareWithRemote(),
            },
            {
              id: "a-compare-commits",
              label: `${t("history")}: ${t("compareCommits")}`,
              group: "Action" as const,
              run: () => openCommitCompare(),
            },
            {
              id: "a-remotes",
              label: `${t("remotes")}: ${t("manageRemotes")}`,
              group: "Action" as const,
              run: () => setRemotesModal({ mode: "manage" }),
            },
            {
              id: "a-remote-add",
              label: `${t("remotes")}: ${t("addRemote")}`,
              group: "Action" as const,
              run: () => setRemotesModal({ mode: "add" }),
            },
          ]
        : []),
      { id: "a-glass-liquid", label: `${t("glassMode")}: ${t("glassLiquid")}`, group: "Appearance", run: () => void updatePrefs({ glassMode: "liquid" }) },
      { id: "a-glass-frosted", label: `${t("glassMode")}: ${t("glassFrosted")}`, group: "Appearance", run: () => void updatePrefs({ glassMode: "frosted" }) },
      { id: "a-glass-solid", label: `${t("glassMode")}: ${t("glassSolid")}`, group: "Appearance", run: () => void updatePrefs({ glassMode: "solid" }) },
      {
        id: "a-reset-layout",
        label: t("resetLayout"),
        group: "Appearance",
        run: () => {
          resetAllLayout();
          notify("info", t("layoutResetDone"));
        },
      },
      { id: "a-terminal", label: t("cmdToggleTerminal"), group: "View", shortcut: "⌘`", run: () => toggleTerminal() },
      { id: "a-settings", label: t("cmdOpenSettings"), group: "App", run: () => setSettingsOpen(true) },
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
        label: `${t("openRepo")}: ${r.name}${branchPart} (${r.path})`,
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
              ref={searchInputRef}
              class="flex-1 bg-transparent outline-none text-[13.5px]"
              placeholder={t("cmdSearchPlaceholder")}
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
                  <span class="text-[10.5px] opacity-50">{groupLabel(act.group)}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
    </Show>
  );
}

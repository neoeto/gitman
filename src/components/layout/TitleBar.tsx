import { For, Show } from "solid-js";
import {
  ArrowDown,
  ArrowUp,
  Command,
  FolderPlus,
  GitBranch,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  X,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import {
  activeRepoPath,
  activeTabId,
  attachSheen,
  busyTask,
  closeTab,
  openPathAsTab,
  prefs,
  refreshAllActiveRepo,
  repoStatus,
  runWithProgress,
  setPaletteOpen,
  setSettingsOpen,
  setSidebarCollapsed,
  sidebarCollapsed,
  switchTab,
  t,
  tabs,
  updatePrefs,
} from "@/stores/appStore";

export function TitleBar() {
  const handleOpenRepo = async () => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      await openPathAsTab(selected);
    }
  };

  const handleFetch = async () => {
    const p = activeRepoPath();
    if (!p) return;
    await runWithProgress(t("fetch"), (jobId, push) =>
      ipc.fetchRemote(jobId, p, null, prefs().fetchPrune, push)
    );
  };

  const handlePull = async () => {
    const p = activeRepoPath();
    if (!p) return;
    await runWithProgress(t("pull"), (jobId, push) =>
      ipc.pullBranch(jobId, p, "ff-only", push).catch(() =>
        ipc.pullBranch(jobId, p, "merge", push)
      )
    );
  };

  const handlePush = async () => {
    const p = activeRepoPath();
    if (!p) return;
    const st = repoStatus();
    await runWithProgress(t("push"), (jobId, push) =>
      ipc.pushBranch(jobId, p, null, null, false, !st?.upstream, false, push)
    );
  };

  const cycleGlass = () => {
    const order = ["liquid", "frosted", "solid"] as const;
    const next = order[(order.indexOf(prefs().glassMode) + 1) % order.length];
    void updatePrefs({ glassMode: next });
  };

  const glassLabel = () => {
    const m = prefs().glassMode;
    return m === "liquid" ? t("glassLiquid") : m === "frosted" ? t("glassFrosted") : t("glassSolid");
  };

  return (
    <header
      data-tauri-drag-region
      class="glass-panel-subtle relative z-20 flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3 pl-[76px]"
      style={{ "border-color": "var(--divider)" }}
    >
      {/* Sidebar toggle + Tabs */}
      <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" data-tauri-drag-region>
        <button
          class="glass-btn !p-1.5 shrink-0 mr-1"
          title={`${t("toggleSidebar")} (⌘\\)`}
          onClick={() => setSidebarCollapsed((v) => !v)}
          ref={attachSheen}
        >
          {sidebarCollapsed() ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}
        </button>
        <For each={tabs()}>
          {(tab) => (
            <div
              class={`glass-pill-tab shrink-0 max-w-[190px] text-[12px] ${
                tab.id === activeTabId() ? "active" : ""
              }`}
              onClick={() => void switchTab(tab.id)}
              title={tab.path}
            >
              <Show
                when={tab.isWorktree}
                fallback={<GitBranch size={12} class="opacity-70 shrink-0" />}
              >
                <Layers size={12} style={{ color: "var(--purple)" }} class="shrink-0" />
              </Show>
              <span class="truncate">{tab.label}</span>
              <button
                class="ml-0.5 rounded-full p-0.5 opacity-50 hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/10"
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTab(tab.id);
                }}
              >
                <X size={11} />
              </button>
            </div>
          )}
        </For>
        <button
          class="glass-btn !p-1.5 !rounded-full shrink-0"
          title={t("openRepo")}
          onClick={() => void handleOpenRepo()}
          ref={attachSheen}
        >
          <Plus size={13} />
        </button>
      </div>

      {/* Sync & Utility Pills */}
      <div class="flex shrink-0 items-center gap-1.5">
        <Show when={activeRepoPath()}>
          <button
            class="glass-btn !py-1 !px-2.5 text-[12px]"
            disabled={!!busyTask()}
            onClick={() => void handleFetch()}
            ref={attachSheen}
            title={t("fetch")}
          >
            <RefreshCw size={12} class={busyTask() ? "animate-spin" : ""} />
            <span class="hidden sm:inline">{t("fetch")}</span>
          </button>

          <button
            class="glass-btn !py-1 !px-2.5 text-[12px]"
            disabled={!!busyTask()}
            onClick={() => void handlePull()}
            ref={attachSheen}
          >
            <ArrowDown size={12} />
            <span class="hidden sm:inline">{t("pull")}</span>
            <Show when={(repoStatus()?.behind ?? 0) > 0}>
              <span
                class="rounded-full px-1.5 text-[10px] font-semibold"
                style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
              >
                {repoStatus()?.behind}
              </span>
            </Show>
          </button>

          <button
            class="glass-btn !py-1 !px-2.5 text-[12px]"
            disabled={!!busyTask()}
            onClick={() => void handlePush()}
            ref={attachSheen}
          >
            <ArrowUp size={12} />
            <span class="hidden sm:inline">{t("push")}</span>
            <Show when={(repoStatus()?.ahead ?? 0) > 0}>
              <span
                class="rounded-full px-1.5 text-[10px] font-semibold"
                style={{ background: "var(--success-soft)", color: "var(--success)" }}
              >
                {repoStatus()?.ahead}
              </span>
            </Show>
          </button>

          <button
            class="glass-btn !p-1.5"
            title={t("refresh")}
            onClick={() => void refreshAllActiveRepo()}
            ref={attachSheen}
          >
            <RefreshCw size={12} />
          </button>
        </Show>

        <Show when={!activeRepoPath()}>
          <button
            class="glass-btn !py-1 !px-2.5 text-[12px]"
            onClick={() => void handleOpenRepo()}
            ref={attachSheen}
          >
            <FolderPlus size={12} />
            <span>{t("openRepo")}</span>
          </button>
        </Show>

        <button
          class="glass-btn !py-1 !px-2 text-[11.5px]"
          title={t("commandPalette")}
          onClick={() => setPaletteOpen(true)}
          ref={attachSheen}
        >
          <Command size={12} />
          <span class="opacity-70">K</span>
        </button>

        <button
          class="glass-btn !py-1 !px-2 text-[11.5px]"
          title={`${t("glassMode")}: ${glassLabel()}`}
          onClick={cycleGlass}
          ref={attachSheen}
        >
          <Sparkles
            size={12}
            style={{ color: prefs().glassMode === "liquid" ? "var(--accent)" : undefined }}
          />
        </button>

        <button
          class="glass-btn !p-1.5"
          title={t("settings")}
          onClick={() => setSettingsOpen(true)}
          ref={attachSheen}
        >
          <Settings size={13} />
        </button>
      </div>
    </header>
  );
}

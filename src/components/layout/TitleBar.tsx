import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import {
  ArrowDown,
  ArrowUp,
  CloudDownload,
  Command,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Settings,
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
  remotes,
  repoStatus,
  runRemoteWithAuth,
  setCloneModalOpen,
  setPaletteOpen,
  setSettingsOpen,
  setSidebarCollapsed,
  sidebarCollapsed,
  switchTab,
  t,
  tabs,
} from "@/stores/appStore";

export function TitleBar() {
  const [addMenuOpen, setAddMenuOpen] = createSignal(false);
  const [addMenuPos, setAddMenuPos] = createSignal({ top: 44, left: 80 });
  let addBtnRef: HTMLButtonElement | undefined;
  let addMenuRef: HTMLDivElement | undefined;

  const handleOpenRepo = async () => {
    setAddMenuOpen(false);
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      await openPathAsTab(selected);
    }
  };

  const handleInitRepo = async () => {
    setAddMenuOpen(false);
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      await ipc.initRepository(selected);
      await openPathAsTab(selected);
    }
  };

  const toggleAddMenu = () => {
    if (addMenuOpen()) {
      setAddMenuOpen(false);
      return;
    }
    if (addBtnRef) {
      const rect = addBtnRef.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 260));
      setAddMenuPos({ top: rect.bottom + 6, left });
    }
    setAddMenuOpen(true);
  };

  createEffect(() => {
    if (!addMenuOpen()) return;
    let rafId = 0;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        (addMenuRef && target && addMenuRef.contains(target)) ||
        (addBtnRef && target && addBtnRef.contains(target))
      ) {
        return;
      }
      setAddMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setAddMenuOpen(false);
      }
    };
    rafId = requestAnimationFrame(() => {
      window.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("keydown", onKeyDown, true);
    });
    onCleanup(() => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    });
  });

  const primaryRemoteHint = () =>
    remotes().find((r) => r.name === "origin")?.fetchUrl ?? remotes()[0]?.fetchUrl;

  const handleFetch = async () => {
    const p = activeRepoPath();
    if (!p) return;
    await runRemoteWithAuth(t("fetch"), primaryRemoteHint(), (jobId, push, auth) =>
      ipc.fetchRemote(jobId, p, null, prefs().fetchPrune, push, auth)
    );
  };

  const handlePull = async () => {
    const p = activeRepoPath();
    if (!p) return;
    await runRemoteWithAuth(t("pull"), primaryRemoteHint(), (jobId, push, auth) =>
      ipc.pullBranch(jobId, p, "ff-only", push, auth).catch((err) => {
        if (err && typeof err === "object" && "auth_kind" in err && err.auth_kind) {
          throw err;
        }
        return ipc.pullBranch(jobId, p, "merge", push, auth);
      })
    );
  };

  const handlePush = async () => {
    const p = activeRepoPath();
    if (!p) return;
    const st = repoStatus();
    await runRemoteWithAuth(t("push"), primaryRemoteHint(), (jobId, push, auth) =>
      ipc.pushBranch(jobId, p, null, null, false, !st?.upstream, false, push, auth)
    );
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
          ref={addBtnRef}
          class="glass-btn !p-1.5 !rounded-full shrink-0"
          title={t("addProject")}
          onClick={toggleAddMenu}
        >
          <Plus size={13} />
        </button>
      </div>

      <Show when={addMenuOpen()}>
        <Portal>
          <div
            ref={addMenuRef}
            class="glass-float glass-refract-rim glass-select-menu rounded-xl p-1.5 w-[248px]"
            style={{
              position: "fixed",
              "z-index": 80,
              top: `${addMenuPos().top}px`,
              left: `${addMenuPos().left}px`,
            }}
          >
            <button
              type="button"
              class="glass-context-item !items-start !py-2"
              onClick={() => void handleOpenRepo()}
            >
              <FolderPlus size={14} class="mt-0.5 shrink-0" style={{ color: "var(--accent)" }} />
              <div class="min-w-0 flex-1">
                <div class="font-medium leading-tight">{t("openLocalRepo")}</div>
                <div class="mt-0.5 text-[10.5px] text-[var(--text-muted)] leading-snug">
                  {t("openLocalRepoDesc")}
                </div>
              </div>
            </button>
            <button
              type="button"
              class="glass-context-item !items-start !py-2"
              onClick={() => {
                setAddMenuOpen(false);
                setCloneModalOpen(true);
              }}
            >
              <CloudDownload size={14} class="mt-0.5 shrink-0" style={{ color: "var(--purple)" }} />
              <div class="min-w-0 flex-1">
                <div class="font-medium leading-tight">{t("cloneFromUrl")}</div>
                <div class="mt-0.5 text-[10.5px] text-[var(--text-muted)] leading-snug">
                  {t("cloneFromUrlDesc")}
                </div>
              </div>
            </button>
            <div class="my-1 border-t" style={{ "border-color": "var(--divider)" }} />
            <button
              type="button"
              class="glass-context-item !items-start !py-2"
              onClick={() => void handleInitRepo()}
            >
              <FolderGit2 size={14} class="mt-0.5 shrink-0 opacity-75" />
              <div class="min-w-0 flex-1">
                <div class="font-medium leading-tight">{t("initRepo")}</div>
                <div class="mt-0.5 text-[10.5px] text-[var(--text-muted)] leading-snug">
                  {t("initRepoDesc")}
                </div>
              </div>
            </button>
          </div>
        </Portal>
      </Show>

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
          <button
            class="glass-btn !py-1 !px-2.5 text-[12px]"
            onClick={() => setCloneModalOpen(true)}
            ref={attachSheen}
          >
            <CloudDownload size={12} />
            <span>{t("cloneRepo")}</span>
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

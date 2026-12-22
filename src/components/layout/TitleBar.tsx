import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import {
  ArrowUp,
  CloudDownload,
  Command,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  GitBranch,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Trash2,
  X,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import type { TabEntry } from "@/lib/types";
import {
  activeRepoPath,
  activeTabId,
  attachSheen,
  busyTask,
  closeTab,
  confirmRemoveRepository,
  handleError,
  openPathAsTab,
  openScanModal,
  pushActiveRepo,
  repos,
  repoStatus,
  setCloneModalOpen,
  setPaletteOpen,
  setSettingsOpen,
  setSidebarCollapsed,
  sidebarCollapsed,
  switchTab,
  t,
  tabs,
} from "@/stores/appStore";
import {
  ContextMenu,
  type ContextMenuEntry,
  type ContextMenuHeader,
  preventContextMenuSelection,
} from "@/components/common/ContextMenu";
import {
  buildRepoSyncMenuItems,
  SYNC_SHORTCUTS,
} from "@/components/common/repoContextItems";

export function TitleBar() {
  const [addMenuOpen, setAddMenuOpen] = createSignal(false);
  const [addMenuPos, setAddMenuPos] = createSignal({ top: 44, left: 80 });
  const [tabMenu, setTabMenu] = createSignal<{ tab: TabEntry; x: number; y: number } | null>(null);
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

  const tabMenuHeader = (): ContextMenuHeader | undefined => {
    const m = tabMenu();
    if (!m) return undefined;
    return {
      badge: m.tab.isWorktree ? t("badgeWorktree") : t("badgeRepo"),
      badgeColor: m.tab.isWorktree ? "var(--purple)" : "var(--accent)",
      title: m.tab.label,
    };
  };

  const buildTabMenuItems = (): ContextMenuEntry[] => {
    const m = tabMenu();
    if (!m) return [];
    const tab = m.tab;
    const isActive = tab.id === activeTabId();
    const matchedRepo = repos().find((r) => r.path === tab.path);
    const items: ContextMenuEntry[] = [
      ...buildRepoSyncMenuItems({
        isActiveRepo: isActive,
        beforeAction: isActive ? undefined : () => switchTab(tab.id),
        showShortcuts: isActive,
      }),
      { kind: "separator" },
      {
        kind: "item",
        label: t("revealInFinder"),
        icon: <FolderOpen size={13} class="opacity-80" />,
        onSelect: () => void ipc.revealInFileManager(tab.path, null).catch(handleError),
      },
      {
        kind: "item",
        label: t("closeTab"),
        icon: <X size={13} class="opacity-80" />,
        onSelect: () => void closeTab(tab.id),
      },
    ];
    if (matchedRepo) {
      items.push(
        { kind: "separator" },
        {
          kind: "item",
          label: t("removeRepo"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => void confirmRemoveRepository(matchedRepo),
        }
      );
    }
    return items;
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
          {(tab) => {
            const isMenuTarget = () => tabMenu()?.tab.id === tab.id;
            return (
              <div
                class={`glass-pill-tab shrink-0 max-w-[190px] text-[12px] select-none ${
                  tab.id === activeTabId() ? "active" : ""
                }`}
                style={{
                  "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
                }}
                onMouseDown={preventContextMenuSelection}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  window.getSelection()?.removeAllRanges();
                  setTabMenu({ tab, x: e.clientX, y: e.clientY });
                }}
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
            );
          }}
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
                openScanModal(null);
              }}
            >
              <FolderSearch size={14} class="mt-0.5 shrink-0" style={{ color: "var(--success)" }} />
              <div class="min-w-0 flex-1">
                <div class="font-medium leading-tight">{t("scanFolderImport")}</div>
                <div class="mt-0.5 text-[10.5px] text-[var(--text-muted)] leading-snug">
                  {t("scanFolderImportDesc")}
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
            onClick={() => void pushActiveRepo()}
            ref={attachSheen}
            title={`${t("push")} (${SYNC_SHORTCUTS.push})`}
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

      <ContextMenu
        open={tabMenu() !== null}
        x={tabMenu()?.x ?? 0}
        y={tabMenu()?.y ?? 0}
        header={tabMenuHeader()}
        items={buildTabMenuItems()}
        onClose={() => setTabMenu(null)}
      />
    </header>
  );
}

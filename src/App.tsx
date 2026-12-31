import { createEffect, createMemo, createSignal, onMount, Show } from "solid-js";
import {
  AlertTriangle,
  Cloud,
  FileDiff,
  FolderPlus,
  FolderSearch,
  FolderTree,
  GitBranch,
  History,
  Layers,
  ScrollText,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import { findGradientPreset } from "@/lib/backgrounds";
import { createSlideState } from "@/lib/motion";
import type { MainView } from "@/lib/types";
import {
  activeRepoPath,
  activeView,
  attachSheen,
  conflictMaximized,
  customBgImage,
  diffMaximized,
  gitEnv,
  gitEnvChecked,
  initApp,
  openPathAsTab,
  openScanModal,
  prefs,
  repoStatus,
  setActiveView,
  setCloneModalOpen,
  setConflictMaximized,
  setDiffMaximized,
  sidebarCollapsed,
  t,
  terminalMaximized,
  terminalOpen,
  workspaceReady,
} from "@/stores/appStore";
import { TitleBar } from "@/components/layout/TitleBar";
import { Sidebar } from "@/components/layout/Sidebar";
import { StatusBar } from "@/components/layout/StatusBar";
import { OperationBanner } from "@/components/conflict/OperationBanner";
import { ChangesView } from "@/components/changes/ChangesView";
import { HistoryView } from "@/components/history/HistoryView";
import { FilesView } from "@/components/files/FilesView";
import { WorktreeView } from "@/components/worktree/WorktreeView";
import { ConflictView } from "@/components/conflict/ConflictView";
import { ReflogView } from "@/components/rebase/ReflogView";
import { InteractiveRebaseModal } from "@/components/rebase/InteractiveRebaseModal";
import { AddWorktreeModal } from "@/components/worktree/AddWorktreeModal";
import { CloneModal } from "@/components/repo/CloneModal";
import { ScanReposModal } from "@/components/repo/ScanReposModal";
import { RemoteManagerModal } from "@/components/repo/RemoteManagerModal";
import { BlameModal } from "@/components/diff/BlameModal";
import { FileHistoryModal } from "@/components/diff/FileHistoryModal";
import { StashPreviewModal } from "@/components/refs/StashPreviewModal";
import { AddSubmoduleModal } from "@/components/refs/AddSubmoduleModal";
import { CommandPalette } from "@/components/common/CommandPalette";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import { SettingsModal } from "@/components/common/SettingsModal";
import { DialogHost } from "@/components/common/DialogModal";
import { AuthHost } from "@/components/common/AuthModal";
import { GitConsoleDrawer } from "@/components/common/GitConsoleDrawer";
import { TerminalDrawer } from "@/components/common/TerminalDrawer";
import { ToastHost } from "@/components/common/Toast";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

export default function App() {
  onMount(() => {
    void initApp();
  });

  const handleOpenRepo = async () => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      await openPathAsTab(selected);
    }
  };

  const handleInitRepo = async () => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      await ipc.initRepository(selected);
      await openPathAsTab(selected);
    }
  };

  const pendingCount = () => {
    const s = repoStatus();
    if (!s) return 0;
    return s.staged.length + s.unstaged.length + s.untracked.length + s.conflicted.length;
  };

  const isConflictFullScreen = () =>
    activeView() === "conflict" && conflictMaximized();
  const isFullScreenWorkbench = () =>
    isConflictFullScreen() ||
    ((activeView() === "changes" || activeView() === "history" || activeView() === "files") &&
      diffMaximized());

  const sidebarPhase = createSlideState(
    () => !(sidebarCollapsed() || isFullScreenWorkbench()),
    175
  );

  let workspaceRowRef: HTMLDivElement | undefined;
  let sidebarDragStartWidth = layout.sidebarWidth;

  const clampSidebarWidth = (next: number) => {
    const rowWidth = workspaceRowRef?.clientWidth ?? window.innerWidth;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.sidebarWidth.max,
      Math.max(LAYOUT_LIMITS.sidebarWidth.min, rowWidth - 360)
    );
    return Math.round(clampNumber(next, LAYOUT_LIMITS.sidebarWidth.min, dynamicMax));
  };

  // Lazy-mount & keep main views alive so switching tabs never remounts DOM or re-fetches IPC mid-animation
  const [mountedViews, setMountedViews] = createSignal<Record<string, boolean>>({
    changes: true,
  });
  createEffect(() => {
    const v = activeView();
    if (v !== "conflict" && !mountedViews()[v]) {
      setMountedViews((prev) => ({ ...prev, [v]: true }));
    }
    if (v !== "changes" && v !== "history" && v !== "files" && diffMaximized()) {
      setDiffMaximized(false);
    }
  });

  const activeBackground = createMemo(() => {
    const p = prefs();
    const opacity = Math.max(0.15, Math.min(1, (p.backgroundOpacity ?? 100) / 100));
    const blur = Math.max(0, Math.min(24, p.backgroundBlur ?? 0));
    if (p.backgroundKind === "preset") {
      const preset = findGradientPreset(p.backgroundValue);
      if (preset) {
        return { kind: "image" as const, src: preset.svgDataUrl, opacity, blur };
      }
    } else if (p.backgroundKind === "solid" && p.backgroundValue) {
      return { kind: "solid" as const, color: p.backgroundValue, opacity, blur: 0 };
    } else if (p.backgroundKind === "image") {
      const img = customBgImage();
      if (img) {
        return { kind: "image" as const, src: img.dataUrl, opacity, blur };
      }
    }
    return null;
  });

  const NavTab = (p: { view: MainView; label: string; icon: any; badge?: number; danger?: boolean }) => (
    <button
      class={`glass-pill-tab text-[12px] ${activeView() === p.view ? "active" : ""}`}
      onClick={() => {
        if (p.view !== "conflict") setConflictMaximized(false);
        setActiveView(p.view);
      }}
    >
      {p.icon}
      <span>{p.label}</span>
      <Show when={(p.badge ?? 0) > 0}>
        <span
          class="rounded-full px-1.5 text-[10px] font-semibold"
          style={{
            background: p.danger ? "var(--danger-soft)" : "var(--accent-soft)",
            color: p.danger ? "var(--danger)" : "var(--accent)",
          }}
        >
          {p.badge}
        </span>
      </Show>
    </button>
  );

  return (
    <div class="liquid-app-shell flex flex-col">
      {/* User-selected global background layer */}
      <Show when={activeBackground()}>
        {(bg) => (
          <div class="app-bg-layer" aria-hidden="true">
            <Show
              when={bg().kind === "solid"}
              fallback={
                <img
                  class="app-bg-media"
                  src={(bg() as { kind: "image"; src: string }).src}
                  alt=""
                  draggable={false}
                  style={{
                    opacity: bg().opacity,
                    filter: bg().blur > 0 ? `blur(${bg().blur}px)` : undefined,
                    transform: bg().blur > 0 ? "scale(1.06)" : undefined,
                  }}
                />
              }
            >
              <div
                class="app-bg-solid"
                style={{
                  background: (bg() as { kind: "solid"; color: string }).color,
                  opacity: bg().opacity,
                }}
              />
            </Show>
          </div>
        )}
      </Show>

      {/* Subtle ambient caustic light orbs for Liquid Glass depth */}
      <div class="liquid-orbs" aria-hidden="true">
        <div class="liquid-orb liquid-orb-1" />
        <div class="liquid-orb liquid-orb-2" />
        <div class="liquid-orb liquid-orb-3" />
      </div>

      <TitleBar />

      <div
        ref={workspaceRowRef}
        class={`relative z-10 flex min-h-0 flex-1 overflow-hidden ${
          terminalOpen() && terminalMaximized() ? "hidden" : ""
        }`}
      >
        <div
          class={`sidebar-shell flex h-full ${
            sidebarPhase() === "opening"
              ? "slide-left-opening"
              : sidebarPhase() === "closing"
              ? "slide-left-closing"
              : ""
          }`}
          style={{
            width: `${layout.sidebarWidth}px`,
            "max-width": "48vw",
            display: sidebarPhase() === "closed" ? "none" : undefined,
          }}
          aria-hidden={sidebarPhase() === "closed" || sidebarPhase() === "closing"}
        >
          <Sidebar />
        </div>

        <Show when={sidebarPhase() === "open"}>
          <ResizeHandle
            orientation="vertical"
            variant="gap"
            class="-mr-2"
            title={t("resizeWidthHint")}
            onDragStart={() => {
              sidebarDragStartWidth = layout.sidebarWidth;
            }}
            onDrag={(dx) => {
              updateLayout("sidebarWidth", clampSidebarWidth(sidebarDragStartWidth + dx));
            }}
            onDragEnd={persistLayout}
            onStep={(step) => {
              updateLayout("sidebarWidth", clampSidebarWidth(layout.sidebarWidth + step), true);
            }}
            onReset={() => resetLayoutKey("sidebarWidth")}
          />
        </Show>

        <main class="flex min-w-0 flex-1 flex-col overflow-hidden">
          <Show when={gitEnvChecked() && !gitEnv()}>
            <div
              class="glass-panel banner-enter mx-2 mt-2 flex items-center gap-2 rounded-xl px-3.5 py-2 text-[12px]"
              style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
            >
              <AlertTriangle size={15} />
              <span>{t("gitMissing")}</span>
            </div>
          </Show>

          <Show
            when={activeRepoPath()}
            fallback={
              <Show when={workspaceReady()} fallback={<div class="flex-1" />}>
                <div class="flex flex-1 items-center justify-center p-6">
                  <div class="glass-float glass-refract-rim flex max-w-md flex-col items-center rounded-3xl p-8 text-center">
                    <div
                      class="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl"
                      style={{
                        background: "linear-gradient(135deg, var(--accent) 0%, var(--purple) 100%)",
                        color: "#fff",
                        "box-shadow": "0 12px 28px rgba(2, 132, 199, 0.32)",
                      }}
                    >
                      <GitBranch size={28} />
                    </div>
                    <h1 class="text-[20px] font-bold tracking-tight">{t("noRepoTitle")}</h1>
                    <p class="mt-1.5 text-[13px] text-[var(--text-secondary)]">
                      {t("noRepoSubtitle")}
                    </p>
                    <div class="mt-6 flex flex-wrap justify-center gap-2">
                      <button
                        class="glass-btn glass-btn-primary !px-4 !py-2"
                        onClick={() => void handleOpenRepo()}
                        ref={attachSheen}
                      >
                        <FolderPlus size={14} />
                        <span>{t("openRepo")}</span>
                      </button>
                      <button
                        class="glass-btn !px-4 !py-2"
                        onClick={() => openScanModal(null)}
                        ref={attachSheen}
                      >
                        <FolderSearch size={14} />
                        <span>{t("scanFolderImport")}</span>
                      </button>
                      <button
                        class="glass-btn !px-4 !py-2"
                        onClick={() => setCloneModalOpen(true)}
                        ref={attachSheen}
                      >
                        <Cloud size={14} />
                        <span>{t("cloneRepo")}</span>
                      </button>
                      <button
                        class="glass-btn !px-4 !py-2"
                        onClick={() => void handleInitRepo()}
                        ref={attachSheen}
                      >
                        <span>{t("initRepo")}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </Show>
            }
          >
            {/* Segmented glass view switcher + inline operation actions */}
            <Show when={!isFullScreenWorkbench()}>
              <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 px-2 pt-2">
                <div class="glass-panel inline-flex items-center gap-0.5 rounded-full p-1">
                  <NavTab view="changes" label={t("changes")} icon={<FileDiff size={13} />} badge={pendingCount()} />
                  <NavTab view="history" label={t("history")} icon={<History size={13} />} />
                  <NavTab view="files" label={t("files")} icon={<FolderTree size={13} />} />
                  <NavTab view="worktrees" label={t("worktrees")} icon={<Layers size={13} />} />
                  <NavTab view="reflog" label={t("reflog")} icon={<ScrollText size={13} />} />
                  <Show when={(repoStatus()?.conflicted.length ?? 0) > 0}>
                    <NavTab
                      view="conflict"
                      label={t("conflicts")}
                      icon={<AlertTriangle size={13} />}
                      badge={repoStatus()?.conflicted.length}
                      danger
                    />
                  </Show>
                </div>
                <OperationBanner />
              </div>
            </Show>

            <div class={`main-stage-wrap min-h-0 flex-1 overflow-hidden ${isFullScreenWorkbench() ? "p-1.5" : "p-2"}`}>
              <Show when={mountedViews().changes}>
                <div
                  class={activeView() === "changes" ? "view-enter h-full" : "hidden h-full"}
                >
                  <ChangesView />
                </div>
              </Show>
              <Show when={mountedViews().history}>
                <div
                  class={activeView() === "history" ? "view-enter h-full" : "hidden h-full"}
                >
                  <HistoryView />
                </div>
              </Show>
              <Show when={mountedViews().files}>
                <div
                  class={activeView() === "files" ? "view-enter h-full" : "hidden h-full"}
                >
                  <FilesView />
                </div>
              </Show>
              <Show when={mountedViews().worktrees}>
                <div
                  class={activeView() === "worktrees" ? "view-enter h-full" : "hidden h-full"}
                >
                  <WorktreeView />
                </div>
              </Show>
              <Show when={mountedViews().reflog}>
                <div
                  class={activeView() === "reflog" ? "view-enter h-full" : "hidden h-full"}
                >
                  <ReflogView />
                </div>
              </Show>
              <Show when={activeView() === "conflict"}>
                <div class="view-enter h-full">
                  <ConflictView />
                </div>
              </Show>
            </div>
          </Show>
        </main>
      </div>

      <GitConsoleDrawer />
      <TerminalDrawer />

      <StatusBar />

      {/* Floating Liquid Glass overlays */}
      <CommandPalette />
      <SettingsModal />
      <CloneModal />
      <ScanReposModal />
      <RemoteManagerModal />
      <AddWorktreeModal />
      <InteractiveRebaseModal />
      <BlameModal />
      <FileHistoryModal />
      <StashPreviewModal />
      <AddSubmoduleModal />
      <DialogHost />
      <AuthHost />
      <ToastHost />
    </div>
  );
}

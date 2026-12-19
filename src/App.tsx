import { createMemo, onMount, Show, Switch, Match } from "solid-js";
import {
  AlertTriangle,
  Cloud,
  FileDiff,
  FolderPlus,
  GitBranch,
  History,
  Layers,
  ScrollText,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import { findGradientPreset } from "@/lib/backgrounds";
import type { MainView } from "@/lib/types";
import {
  activeRepoPath,
  activeView,
  attachSheen,
  conflictMaximized,
  customBgImage,
  gitEnv,
  initApp,
  openPathAsTab,
  prefs,
  repoStatus,
  setActiveView,
  setCloneModalOpen,
  setConflictMaximized,
  sidebarCollapsed,
  t,
} from "@/stores/appStore";
import { TitleBar } from "@/components/layout/TitleBar";
import { Sidebar } from "@/components/layout/Sidebar";
import { StatusBar } from "@/components/layout/StatusBar";
import { OperationBanner } from "@/components/conflict/OperationBanner";
import { ChangesView } from "@/components/changes/ChangesView";
import { HistoryView } from "@/components/history/HistoryView";
import { WorktreeView } from "@/components/worktree/WorktreeView";
import { ConflictView } from "@/components/conflict/ConflictView";
import { ReflogView } from "@/components/rebase/ReflogView";
import { InteractiveRebaseModal } from "@/components/rebase/InteractiveRebaseModal";
import { AddWorktreeModal } from "@/components/worktree/AddWorktreeModal";
import { CloneModal } from "@/components/repo/CloneModal";
import { BlameModal } from "@/components/diff/BlameModal";
import { CommandPalette } from "@/components/common/CommandPalette";
import { SettingsModal } from "@/components/common/SettingsModal";
import { LiquidFilters } from "@/components/common/LiquidFilters";
import { ToastHost } from "@/components/common/Toast";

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
      <LiquidFilters />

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

      <div class="relative z-10 flex min-h-0 flex-1 overflow-hidden">
        <div
          class={`sidebar-shell flex h-full ${
            sidebarCollapsed() || isConflictFullScreen() ? "collapsed" : ""
          }`}
        >
          <Sidebar />
        </div>

        <main class="flex min-w-0 flex-1 flex-col overflow-hidden">
          <Show when={!gitEnv()}>
            <div
              class="glass-panel banner-enter mx-2 mt-2 flex items-center gap-2 rounded-xl px-3.5 py-2 text-[12px]"
              style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
            >
              <AlertTriangle size={15} />
              <span>{t("gitMissing")}</span>
            </div>
          </Show>

          <div class={`collapse-v shrink-0 ${isConflictFullScreen() ? "collapsed" : ""}`}>
            <div class="collapse-v-inner">
              <OperationBanner />
            </div>
          </div>

          <Show
            when={activeRepoPath()}
            fallback={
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
            }
          >
            {/* Segmented glass view switcher */}
            <div class={`collapse-v shrink-0 ${isConflictFullScreen() ? "collapsed" : ""}`}>
              <div class="collapse-v-inner">
                <div class="flex shrink-0 items-center justify-between gap-2 px-2 pt-2">
                  <div class="glass-panel inline-flex items-center gap-0.5 rounded-full p-1">
                    <NavTab view="changes" label={t("changes")} icon={<FileDiff size={13} />} badge={pendingCount()} />
                    <NavTab view="history" label={t("history")} icon={<History size={13} />} />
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
                </div>
              </div>
            </div>

            <div class={`main-stage-wrap min-h-0 flex-1 overflow-hidden ${isConflictFullScreen() ? "p-1.5" : "p-2"}`}>
              <Switch>
                <Match when={activeView() === "changes"}>
                  <div class="view-enter h-full"><ChangesView /></div>
                </Match>
                <Match when={activeView() === "history"}>
                  <div class="view-enter h-full"><HistoryView /></div>
                </Match>
                <Match when={activeView() === "worktrees"}>
                  <div class="view-enter h-full"><WorktreeView /></div>
                </Match>
                <Match when={activeView() === "reflog"}>
                  <div class="view-enter h-full"><ReflogView /></div>
                </Match>
                <Match when={activeView() === "conflict"}>
                  <div class="view-enter h-full"><ConflictView /></div>
                </Match>
              </Switch>
            </div>
          </Show>
        </main>
      </div>

      <StatusBar />

      {/* Floating Liquid Glass overlays */}
      <CommandPalette />
      <SettingsModal />
      <CloneModal />
      <AddWorktreeModal />
      <InteractiveRebaseModal />
      <BlameModal />
      <ToastHost />
    </div>
  );
}

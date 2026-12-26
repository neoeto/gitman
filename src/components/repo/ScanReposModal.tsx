import { createEffect, createMemo, createSignal, For, on, Show, untrack } from "solid-js";
import {
  Check,
  FolderGit2,
  FolderOpen,
  FolderSearch,
  Layers,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import type {
  DiscoveredRepo,
  ImportRepoItem,
  RepoGroup,
  RepoGroupColor,
} from "@/lib/types";
import { GROUP_COLOR_OPTIONS } from "@/lib/repoGroups";
import {
  groups,
  handleError,
  importScannedRepositories,
  notify,
  scanModalDefaultGroupId,
  scanModalOpen,
  setScanModalDefaultGroupId,
  setScanModalOpen,
  t,
} from "@/stores/appStore";
import { GlassSelect, type GlassSelectOption } from "@/components/common/GlassSelect";

const LAST_SCAN_DIR_KEY = "gitman:lastScanRootDir";

type GroupAssignMode = "none" | "existing" | "new" | "autoFolder";

export function ScanReposModal() {
  let rootDirInputRef: HTMLInputElement | undefined;
  let newGroupNameInputRef: HTMLInputElement | undefined;
  const [rootDir, setRootDir] = createSignal(
    (() => {
      try {
        return window.localStorage.getItem(LAST_SCAN_DIR_KEY) ?? "";
      } catch {
        return "";
      }
    })()
  );
  const [maxDepth, setMaxDepth] = createSignal("3");
  const [scanning, setScanning] = createSignal(false);
  const [importing, setImporting] = createSignal(false);
  const [hasScanned, setHasScanned] = createSignal(false);
  const [discovered, setDiscovered] = createSignal<DiscoveredRepo[]>([]);
  const [selectedPaths, setSelectedPaths] = createSignal<Set<string>>(new Set());
  const [listFilter, setListFilter] = createSignal("");
  const [hideAdded, setHideAdded] = createSignal(false);

  const [groupMode, setGroupMode] = createSignal<GroupAssignMode>("none");
  const [targetGroupId, setTargetGroupId] = createSignal<string>("");
  const [newGroupName, setNewGroupName] = createSignal("");
  const [newGroupColor, setNewGroupColor] = createSignal<RepoGroupColor>("sky");

  // Sync default group and auto-focus root dir input when modal opens
  createEffect(
    on(scanModalOpen, (isOpen) => {
      if (!isOpen) return;
      const defGid = untrack(scanModalDefaultGroupId);
      const allGroups = untrack(groups);
      if (defGid && allGroups.some((g) => g.id === defGid)) {
        setGroupMode("existing");
        setTargetGroupId(defGid);
      } else if (allGroups.length > 0 && !untrack(targetGroupId)) {
        setTargetGroupId(allGroups[0].id);
      }
      requestAnimationFrame(() => rootDirInputRef?.focus());
    })
  );

  // Auto-focus new group name input when switching group assignment mode to "new"
  createEffect(
    on(
      groupMode,
      (mode) => {
        if (untrack(scanModalOpen) && mode === "new") {
          requestAnimationFrame(() => newGroupNameInputRef?.focus());
        }
      },
      { defer: true }
    )
  );

  const depthOptions = createMemo<GlassSelectOption[]>(() => [
    { value: "1", label: `1 ${t("scanDepthLayer")}` },
    { value: "2", label: `2 ${t("scanDepthLayer")}` },
    { value: "3", label: `3 ${t("scanDepthLayer")}` },
    { value: "4", label: `4 ${t("scanDepthLayer")}` },
    { value: "5", label: `5 ${t("scanDepthLayer")}` },
  ]);

  const groupModeOptions = createMemo<GlassSelectOption<GroupAssignMode>[]>(() => [
    { value: "none", label: t("scanGroupModeNone") },
    {
      value: "existing",
      label: t("scanGroupModeExisting"),
      disabled: groups().length === 0,
    },
    { value: "new", label: t("scanGroupModeNew") },
    { value: "autoFolder", label: t("scanGroupModeAutoFolder") },
  ]);

  const existingGroupOptions = createMemo<GlassSelectOption[]>(() =>
    groups().map((g) => ({ value: g.id, label: g.name }))
  );

  const visibleRepos = createMemo(() => {
    const q = listFilter().trim().toLowerCase();
    const hide = hideAdded();
    return discovered().filter((r) => {
      if (hide && r.alreadyAdded) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.relPath.toLowerCase().includes(q) ||
        r.parentFolder.toLowerCase().includes(q)
      );
    });
  });

  const selectableCount = createMemo(
    () => discovered().filter((r) => !r.alreadyAdded).length
  );
  const selectedCount = createMemo(() => selectedPaths().size);

  const autoFolderPreview = createMemo(() => {
    if (groupMode() !== "autoFolder") return [];
    const sel = selectedPaths();
    const names = new Set<string>();
    for (const r of discovered()) {
      if (sel.has(r.path) && r.parentFolder) {
        names.add(r.parentFolder);
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  });

  const canImport = createMemo(() => {
    if (importing() || scanning() || selectedCount() === 0) return false;
    if (groupMode() === "existing" && !targetGroupId()) return false;
    if (groupMode() === "new" && !newGroupName().trim()) return false;
    return true;
  });

  const runScan = async (dirOverride?: string) => {
    const target = (dirOverride ?? rootDir()).trim();
    if (!target) return;
    setScanning(true);
    setHasScanned(true);
    try {
      window.localStorage.setItem(LAST_SCAN_DIR_KEY, target);
    } catch {
      // ignore
    }
    try {
      const list = await ipc.scanGitRepositories(target, Number(maxDepth()));
      setDiscovered(list);
      const initialSel = new Set<string>();
      for (const r of list) {
        if (!r.alreadyAdded) initialSel.add(r.path);
      }
      setSelectedPaths(initialSel);
    } catch (err) {
      handleError(err);
      setDiscovered([]);
      setSelectedPaths(new Set<string>());
    } finally {
      setScanning(false);
    }
  };

  const pickRootDir = async () => {
    const sel = await open({
      directory: true,
      multiple: false,
      defaultPath: rootDir().trim() || undefined,
    });
    if (typeof sel === "string") {
      setRootDir(sel);
      await runScan(sel);
    }
  };

  const toggleSelect = (repo: DiscoveredRepo) => {
    if (repo.alreadyAdded) return;
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(repo.path)) next.delete(repo.path);
      else next.add(repo.path);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (const r of visibleRepos()) {
        if (!r.alreadyAdded) next.add(r.path);
      }
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedPaths(new Set<string>());
  };

  const closeModal = () => {
    setScanModalOpen(false);
    setScanModalDefaultGroupId(null);
    setListFilter("");
    setNewGroupName("");
  };

  const handleImport = async () => {
    if (!canImport()) return;
    setImporting(true);
    try {
      const sel = selectedPaths();
      const chosen = discovered().filter((r) => !r.alreadyAdded && sel.has(r.path));
      const mode = groupMode();
      const newGroupsToCreate: RepoGroup[] = [];
      let items: ImportRepoItem[] = [];

      if (mode === "none") {
        items = chosen.map((r) => ({ path: r.path, groupId: null }));
      } else if (mode === "existing") {
        const gid = targetGroupId() || null;
        items = chosen.map((r) => ({ path: r.path, groupId: gid }));
      } else if (mode === "new") {
        const gid = `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        newGroupsToCreate.push({
          id: gid,
          name: newGroupName().trim(),
          collapsed: false,
          color: newGroupColor(),
        });
        items = chosen.map((r) => ({ path: r.path, groupId: gid }));
      } else if (mode === "autoFolder") {
        const existingByName = new Map<string, string>();
        for (const g of groups()) {
          existingByName.set(g.name.toLowerCase(), g.id);
        }
        const createdByName = new Map<string, string>();
        let colorCursor = groups().length;

        items = chosen.map((r) => {
          const folder = r.parentFolder.trim();
          if (!folder) return { path: r.path, groupId: null };
          const key = folder.toLowerCase();
          const existingId = existingByName.get(key) ?? createdByName.get(key);
          if (existingId) {
            return { path: r.path, groupId: existingId };
          }
          const gid = `grp-${Date.now()}-${colorCursor}-${Math.random().toString(36).slice(2, 5)}`;
          const color = GROUP_COLOR_OPTIONS[colorCursor % GROUP_COLOR_OPTIONS.length].id;
          colorCursor++;
          newGroupsToCreate.push({
            id: gid,
            name: folder,
            collapsed: false,
            color,
          });
          createdByName.set(key, gid);
          return { path: r.path, groupId: gid };
        });
      }

      const added = await importScannedRepositories(
        items,
        newGroupsToCreate.length > 0 ? newGroupsToCreate : undefined
      );
      notify("success", `${t("scanImportDone")} (${added})`);
      closeModal();
    } finally {
      setImporting(false);
    }
  };

  return (
    <Show when={scanModalOpen()}>
      <div
        class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget && !importing()) closeModal();
        }}
      >
        <div class="modal-card glass-float glass-refract-rim flex max-h-[86vh] w-full max-w-2xl flex-col rounded-2xl p-4">
          {/* Header */}
          <div class="mb-3 flex shrink-0 items-center justify-between">
            <h3 class="flex items-center gap-2 text-[14.5px] font-semibold">
              <FolderSearch size={16} style={{ color: "var(--accent)" }} />
              <span>{t("scanFolderImport")}</span>
            </h3>
            <button
              type="button"
              class="glass-btn !p-1"
              onClick={closeModal}
              disabled={importing()}
              title={t("close")}
            >
              <X size={14} />
            </button>
          </div>

          {/* Directory + Depth Controls */}
          <div class="shrink-0 space-y-2 pb-3 border-b" style={{ "border-color": "var(--divider)" }}>
            <div class="flex items-center gap-1.5">
              <input
                ref={rootDirInputRef}
                class="glass-input flex-1 font-mono text-[12px]"
                placeholder={t("scanRootDirPlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={rootDir()}
                onInput={(e) => setRootDir(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void runScan();
                }}
              />
              <button
                type="button"
                class="glass-btn !px-2.5 text-[11.5px] shrink-0"
                onClick={() => void pickRootDir()}
                disabled={scanning() || importing()}
              >
                <FolderOpen size={12.5} />
                <span>{t("cloneBrowse")}</span>
              </button>
              <GlassSelect
                size="sm"
                class="w-[92px] shrink-0"
                value={maxDepth()}
                options={depthOptions()}
                onChange={setMaxDepth}
                disabled={scanning() || importing()}
                title={t("scanDepthLabel")}
              />
              <button
                type="button"
                class="glass-btn glass-btn-primary !px-3 text-[11.5px] shrink-0"
                disabled={!rootDir().trim() || scanning() || importing()}
                onClick={() => void runScan()}
              >
                <Show when={scanning()} fallback={<Search size={12.5} />}>
                  <Loader2 size={12.5} class="animate-spin" />
                </Show>
                <span>{t("scanStart")}</span>
              </button>
            </div>
            <div class="text-[11px] text-[var(--text-muted)]">{t("scanHint")}</div>
          </div>

          {/* Results Toolbar + List */}
          <div class="min-h-0 flex-1 flex flex-col py-2.5 overflow-hidden">
            <Show when={discovered().length > 0}>
              <div class="mb-2 flex shrink-0 flex-wrap items-center gap-2">
                <div class="relative flex-1 min-w-[160px]">
                  <Search
                    size={12}
                    class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                  />
                  <input
                    class="glass-input w-full !py-1 !pl-7 text-[11.5px]"
                    placeholder={t("scanFilterPlaceholder")}
                    value={listFilter()}
                    onInput={(e) => setListFilter(e.currentTarget.value)}
                  />
                </div>
                <label class="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={hideAdded()}
                    onChange={(e) => setHideAdded(e.currentTarget.checked)}
                  />
                  <span>{t("scanHideAdded")}</span>
                </label>
                <button
                  type="button"
                  class="glass-btn !py-0.5 !px-2 text-[11px]"
                  onClick={selectAllVisible}
                >
                  {t("selectAll")}
                </button>
                <button
                  type="button"
                  class="glass-btn !py-0.5 !px-2 text-[11px]"
                  onClick={clearSelection}
                >
                  {t("clearSelection")}
                </button>
              </div>
            </Show>

            <div
              class="min-h-[180px] flex-1 overflow-y-auto rounded-xl border p-1.5 space-y-1"
              style={{
                "border-color": "var(--divider)",
                background: "var(--glass-bg-subtle)",
              }}
            >
              <Show when={scanning()}>
                <div class="flex h-40 flex-col items-center justify-center gap-2 text-[12px] text-[var(--text-muted)]">
                  <Loader2 size={20} class="animate-spin" style={{ color: "var(--accent)" }} />
                  <span>{t("scanningRepos")}</span>
                </div>
              </Show>

              <Show when={!scanning() && !hasScanned()}>
                <div class="flex h-40 flex-col items-center justify-center gap-2 text-center text-[12px] text-[var(--text-muted)]">
                  <FolderSearch size={24} class="opacity-50" />
                  <div>{t("scanChooseDirPrompt")}</div>
                </div>
              </Show>

              <Show when={!scanning() && hasScanned() && discovered().length === 0}>
                <div class="flex h-40 flex-col items-center justify-center gap-1 text-center text-[12px] text-[var(--text-muted)]">
                  <div>{t("scanNoReposFound")}</div>
                </div>
              </Show>

              <Show when={!scanning() && discovered().length > 0}>
                <For each={visibleRepos()}>
                  {(repo) => {
                    const checked = () => selectedPaths().has(repo.path);
                    return (
                      <div
                        class={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] transition-colors ${
                          repo.alreadyAdded
                            ? "opacity-55 cursor-default"
                            : "cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                        }`}
                        style={{
                          background: checked() ? "var(--accent-soft)" : undefined,
                        }}
                        onClick={() => toggleSelect(repo)}
                      >
                        <input
                          type="checkbox"
                          class="shrink-0"
                          checked={checked()}
                          disabled={repo.alreadyAdded}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleSelect(repo)}
                        />
                        <Show
                          when={repo.isWorktree}
                          fallback={<FolderGit2 size={13.5} class="shrink-0 opacity-75" />}
                        >
                          <Layers size={13.5} class="shrink-0" style={{ color: "var(--purple)" }} />
                        </Show>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5">
                            <span class="truncate font-medium">{repo.name}</span>
                            <Show when={repo.isWorktree}>
                              <span
                                class="rounded px-1 py-[0.5px] text-[9.5px] font-semibold"
                                style={{
                                  background: "var(--purple-soft)",
                                  color: "var(--purple)",
                                }}
                              >
                                {t("badgeWorktree")}
                              </span>
                            </Show>
                          </div>
                          <div class="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                            {repo.relPath || repo.path}
                          </div>
                        </div>
                        <Show when={repo.alreadyAdded}>
                          <span
                            class="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              background: "var(--glass-pill-bg)",
                              color: "var(--text-muted)",
                            }}
                          >
                            <Check size={10} />
                            {t("scanAlreadyAdded")}
                          </span>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </Show>
            </div>
          </div>

          {/* Group Assignment Options */}
          <div
            class="shrink-0 space-y-2 border-t pt-2.5 pb-3"
            style={{ "border-color": "var(--divider)" }}
          >
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[11.5px] font-medium text-[var(--text-secondary)] shrink-0">
                {t("scanAssignGroupLabel")}:
              </span>
              <GlassSelect
                size="sm"
                class="min-w-[180px]"
                value={groupMode()}
                options={groupModeOptions()}
                onChange={setGroupMode}
              />

              <Show when={groupMode() === "existing"}>
                <GlassSelect
                  size="sm"
                  class="min-w-[160px] flex-1"
                  value={targetGroupId()}
                  options={existingGroupOptions()}
                  onChange={setTargetGroupId}
                />
              </Show>

              <Show when={groupMode() === "new"}>
                <input
                  ref={newGroupNameInputRef}
                  class="glass-input flex-1 min-w-[140px] !py-1 text-[11.5px]"
                  placeholder={t("groupNamePlaceholder")}
                  value={newGroupName()}
                  onInput={(e) => setNewGroupName(e.currentTarget.value)}
                />
                <div class="flex items-center gap-1">
                  <For each={GROUP_COLOR_OPTIONS}>
                    {(opt) => (
                      <button
                        type="button"
                        class="flex h-5 w-5 items-center justify-center rounded-full cursor-pointer transition-transform"
                        style={{
                          background: opt.hex,
                          transform: newGroupColor() === opt.id ? "scale(1.15)" : undefined,
                          "box-shadow":
                            newGroupColor() === opt.id
                              ? "0 0 0 2px var(--solid-surface, #fff), 0 0 0 3.5px var(--accent)"
                              : undefined,
                        }}
                        onClick={() => setNewGroupColor(opt.id)}
                      />
                    )}
                  </For>
                </div>
              </Show>
            </div>

            <Show when={groupMode() === "autoFolder" && autoFolderPreview().length > 0}>
              <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Sparkles size={11.5} style={{ color: "var(--accent)" }} />
                <span>{t("scanAutoFolderPreview")}:</span>
                <For each={autoFolderPreview().slice(0, 8)}>
                  {(name) => (
                    <span
                      class="rounded-full px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)]"
                      style={{ background: "var(--glass-pill-bg)" }}
                    >
                      {name}
                    </span>
                  )}
                </For>
                <Show when={autoFolderPreview().length > 8}>
                  <span class="text-[10px]">+{autoFolderPreview().length - 8}</span>
                </Show>
              </div>
            </Show>
          </div>

          {/* Footer */}
          <div class="flex shrink-0 items-center justify-between gap-2">
            <div class="text-[11px] text-[var(--text-muted)]">
              <Show when={discovered().length > 0}>
                {t("scanSummaryFound")}: {discovered().length} · {t("scanSummaryImportable")}:{" "}
                {selectableCount()}
              </Show>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="glass-btn !px-3.5 !py-1.5 text-[12px]"
                onClick={closeModal}
                disabled={importing()}
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                class="glass-btn glass-btn-primary !px-4 !py-1.5 text-[12px]"
                disabled={!canImport()}
                onClick={() => void handleImport()}
              >
                <Show when={importing()}>
                  <Loader2 size={12.5} class="animate-spin" />
                </Show>
                <span>
                  {t("scanImportSelected")} ({selectedCount()})
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}

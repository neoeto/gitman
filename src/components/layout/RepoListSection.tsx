import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Flame,
  FolderGit2,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  GitBranch,
  GripVertical,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  UnfoldHorizontal,
  X,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import type {
  RepoEntry,
  RepoGroup,
  RepoGroupColor,
  RepoOrderUpdate,
  RepoSortMode,
  RepoSummary,
} from "@/lib/types";
import {
  buildDuplicateParentMap,
  GROUP_COLOR_OPTIONS,
  resolveGroupColor,
  sortRepos,
} from "@/lib/repoGroups";
import {
  activeRepoPath,
  confirmRemoveRepository,
  createRepoGroup,
  deleteRepoGroup,
  groups,
  handleError,
  moveRepoToGroup,
  notify,
  openPathAsTab,
  openScanModal,
  prefs,
  refreshRepoSummaries,
  relocateRepository,
  renameRepoGroup,
  reorderRepoGroups,
  reorderRepos,
  repos,
  repoSummaries,
  repoSummariesLoading,
  setAllRepoGroupsCollapsed,
  setRepoGroupColor,
  setRepoSortMode,
  t,
  toggleRepoFavorite,
  toggleRepoGroupCollapsed,
  workspaceReady,
} from "@/stores/appStore";
import { layout, updateLayout } from "@/stores/layoutStore";
import {
  ContextMenu,
  type ContextMenuEntry,
  type ContextMenuHeader,
  preventContextMenuSelection,
} from "@/components/common/ContextMenu";
import { buildRepoSyncMenuItems } from "@/components/common/repoContextItems";
import { confirmDialog, promptDialog } from "@/stores/dialogStore";
import type { I18nKey } from "@/lib/i18n";

type QuickFilter = "all" | "favorites" | "dirty" | "sync" | "missing";

type RepoMenuState =
  | { kind: "repo"; repo: RepoEntry; x: number; y: number }
  | { kind: "group"; group: RepoGroup; x: number; y: number };

type DragPayload =
  | { kind: "repo"; repo: RepoEntry }
  | { kind: "group"; group: RepoGroup };

type DropTarget =
  | { kind: "repo"; path: string; groupId: string | null; position: "before" | "after" }
  | { kind: "group"; groupId: string }
  | { kind: "ungrouped" }
  | { kind: "groupOrder"; groupId: string; position: "before" | "after" };

export interface RepoListSectionProps {
  sectionBtnClass: string;
  scrollContainer?: () => HTMLElement | undefined;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const COLOR_I18N: Record<RepoGroupColor, I18nKey> = {
  sky: "groupColorSky",
  emerald: "groupColorEmerald",
  violet: "groupColorViolet",
  amber: "groupColorAmber",
  rose: "groupColorRose",
  slate: "groupColorSlate",
};

export function RepoListSection(props: RepoListSectionProps) {
  const [internalOpenRepos, setInternalOpenRepos] = createSignal(true);
  const openRepos = () => props.open ?? internalOpenRepos();
  const setOpenRepos = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(openRepos()) : next;
    if (props.onOpenChange) {
      props.onOpenChange(resolved);
    } else {
      setInternalOpenRepos(resolved);
    }
  };
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [quickFilter, setQuickFilter] = createSignal<QuickFilter>("all");
  const [sortMenuOpen, setSortMenuOpen] = createSignal(false);
  const [sortMenuPos, setSortMenuPos] = createSignal({ top: 80, left: 16 });
  const [ctxMenu, setCtxMenu] = createSignal<RepoMenuState | null>(null);

  // Pointer drag-and-drop state
  const [dragging, setDragging] = createSignal<DragPayload | null>(null);
  const [dragPos, setDragPos] = createSignal({ x: 0, y: 0 });
  const [dropTarget, setDropTarget] = createSignal<DropTarget | null>(null);
  let suppressClickUntil = 0;

  let sortBtnRef: HTMLButtonElement | undefined;
  let sortMenuRef: HTMLDivElement | undefined;
  let searchInputRef: HTMLInputElement | undefined;

  const sortMode = () => prefs().repoSort ?? "manual";
  const showSearchBar = () =>
    searchOpen() ||
    searchQuery().length > 0 ||
    quickFilter() !== "all" ||
    repos().length >= 5;

  const isFiltering = () => searchQuery().trim().length > 0 || quickFilter() !== "all";

  const duplicateParentMap = createMemo(() => buildDuplicateParentMap(repos()));
  const groupNameMap = createMemo(() => {
    const map = new Map<string, string>();
    for (const g of groups()) map.set(g.id, g.name);
    return map;
  });

  // Counts for quick filter pills
  const filterCounts = createMemo(() => {
    const all = repos();
    const sums = repoSummaries();
    let favorites = 0;
    let dirty = 0;
    let sync = 0;
    let missing = 0;
    for (const r of all) {
      if (r.favorite) favorites++;
      const s = sums[r.path];
      if (!s) continue;
      if (!s.exists || !s.validRepo) {
        missing++;
      } else {
        if (s.dirtyCount > 0 || s.conflictCount > 0) dirty++;
        if (s.ahead > 0 || s.behind > 0) sync++;
      }
    }
    return { total: all.length, favorites, dirty, sync, missing };
  });

  const sortedAllRepos = createMemo(() => sortRepos(repos(), sortMode(), repoSummaries()));

  const filteredRepos = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const f = quickFilter();
    const sums = repoSummaries();
    const gNames = groupNameMap();

    return sortedAllRepos().filter((r) => {
      const s = sums[r.path];
      if (f === "favorites" && !r.favorite) return false;
      if (f === "dirty" && (!s || !s.exists || !s.validRepo || (s.dirtyCount === 0 && s.conflictCount === 0))) {
        return false;
      }
      if (f === "sync" && (!s || !s.exists || !s.validRepo || (s.ahead === 0 && s.behind === 0))) {
        return false;
      }
      if (f === "missing" && (!s || (s.exists && s.validRepo))) {
        return false;
      }
      if (!q) return true;
      const gName = r.groupId ? gNames.get(r.groupId) ?? "" : "";
      const branch = s?.branch ?? "";
      return (
        r.name.toLowerCase().includes(q) ||
        r.path.toLowerCase().includes(q) ||
        gName.toLowerCase().includes(q) ||
        branch.toLowerCase().includes(q)
      );
    });
  });

  const favoriteRepos = createMemo(() => filteredRepos().filter((r) => r.favorite));

  const reposByGroup = createMemo(() => {
    const map = new Map<string | null, RepoEntry[]>();
    for (const g of groups()) map.set(g.id, []);
    map.set(null, []);
    for (const r of filteredRepos()) {
      const gid = r.groupId && map.has(r.groupId) ? r.groupId : null;
      map.get(gid)!.push(r);
    }
    return map;
  });

  // Aggregate status indicators per group (useful when a group is collapsed)
  const groupHealthMap = createMemo(() => {
    const sums = repoSummaries();
    const map = new Map<string, { dirty: boolean; missing: boolean; sync: boolean }>();
    for (const r of repos()) {
      if (!r.groupId) continue;
      const s = sums[r.path];
      if (!s) continue;
      const cur = map.get(r.groupId) ?? { dirty: false, missing: false, sync: false };
      if (!s.exists || !s.validRepo) cur.missing = true;
      else {
        if (s.dirtyCount > 0 || s.conflictCount > 0) cur.dirty = true;
        if (s.ahead > 0 || s.behind > 0) cur.sync = true;
      }
      map.set(r.groupId, cur);
    }
    return map;
  });

  // Close sort menu on outside click / Escape
  createEffect(() => {
    if (!sortMenuOpen()) return;
    let rafId = 0;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        (sortMenuRef && target && sortMenuRef.contains(target)) ||
        (sortBtnRef && target && sortBtnRef.contains(target))
      ) {
        return;
      }
      setSortMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSortMenuOpen(false);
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

  const toggleSortMenu = (e: MouseEvent) => {
    e.stopPropagation();
    if (sortMenuOpen()) {
      setSortMenuOpen(false);
      return;
    }
    if (sortBtnRef) {
      const rect = sortBtnRef.getBoundingClientRect();
      const width = 186;
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
      setSortMenuPos({ top: rect.bottom + 5, left });
    }
    setSortMenuOpen(true);
  };

  const handleCreateGroup = async (assignRepoPath?: string) => {
    const name = await promptDialog({
      title: t("newGroupTitle"),
      label: t("groupNameLabel"),
      placeholder: t("groupNamePlaceholder"),
      confirmLabel: t("createGroup"),
    });
    if (!name?.trim()) return;
    const paletteIdx = groups().length % GROUP_COLOR_OPTIONS.length;
    const created = await createRepoGroup(name.trim(), GROUP_COLOR_OPTIONS[paletteIdx].id);
    if (created) {
      if (assignRepoPath) {
        await moveRepoToGroup(assignRepoPath, created.id);
      }
      notify("success", `${t("groupCreated")}: ${created.name}`);
    }
  };

  const handleRenameGroup = async (group: RepoGroup) => {
    const nextName = await promptDialog({
      title: t("renameGroupTitle"),
      detail: group.name,
      label: t("groupNameLabel"),
      placeholder: t("groupNamePlaceholder"),
      defaultValue: group.name,
      confirmLabel: t("save"),
    });
    if (!nextName?.trim() || nextName.trim() === group.name) return;
    await renameRepoGroup(group.id, nextName.trim());
  };

  const handleOpenRepoIntoGroup = async (groupId: string) => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      await openPathAsTab(selected, false, groupId);
    }
  };

  const handleClickRepo = async (repo: RepoEntry) => {
    if (Date.now() < suppressClickUntil) return;
    const sum = repoSummaries()[repo.path];
    if (sum && (!sum.exists || !sum.validRepo)) {
      const ok = await confirmDialog({
        title: t("repoMissingTitle"),
        description: t("repoMissingDesc"),
        detail: repo.path,
        confirmLabel: t("relocateRepo"),
      });
      if (ok) {
        await relocateRepository(repo.path);
      }
      return;
    }
    await openPathAsTab(repo.path);
  };

  const moveRepoStep = async (repo: RepoEntry, delta: -1 | 1) => {
    const visualAll = sortedAllRepos();
    const siblings = visualAll.filter((r) => (r.groupId ?? null) === (repo.groupId ?? null));
    const idx = siblings.findIndex((r) => r.path === repo.path);
    const swapIdx = idx + delta;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return;
    const targetPath = siblings[swapIdx].path;

    const fullIdxA = visualAll.findIndex((r) => r.path === repo.path);
    const fullIdxB = visualAll.findIndex((r) => r.path === targetPath);
    if (fullIdxA < 0 || fullIdxB < 0) return;

    const next = [...visualAll];
    const tmp = next[fullIdxA];
    next[fullIdxA] = next[fullIdxB];
    next[fullIdxB] = tmp;

    const payload: RepoOrderUpdate[] = next.map((r) => ({
      path: r.path,
      groupId: r.groupId ?? null,
    }));
    await reorderRepos(payload, true);
  };

  const moveGroupStep = async (groupId: string, delta: -1 | 1) => {
    const list = [...groups()];
    const idx = list.findIndex((g) => g.id === groupId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return;
    const [moved] = list.splice(idx, 1);
    list.splice(nextIdx, 0, moved);
    await reorderRepoGroups(list);
  };

  // --- Pointer-based Drag-and-Drop Engine (WKWebView-safe) ---
  const commitDrop = async (payload: DragPayload, target: DropTarget) => {
    if (payload.kind === "group" && target.kind === "groupOrder") {
      if (payload.group.id === target.groupId) return;
      const list = [...groups()];
      const fromIdx = list.findIndex((g) => g.id === payload.group.id);
      if (fromIdx < 0) return;
      const [moved] = list.splice(fromIdx, 1);
      let toIdx = list.findIndex((g) => g.id === target.groupId);
      if (toIdx < 0) return;
      if (target.position === "after") toIdx += 1;
      list.splice(toIdx, 0, moved);
      await reorderRepoGroups(list);
      return;
    }

    if (payload.kind === "repo") {
      const visualAll = sortedAllRepos();
      const withoutDragged = visualAll.filter((r) => r.path !== payload.repo.path);

      if (target.kind === "repo") {
        if (target.path === payload.repo.path) return;
        let insertIdx = withoutDragged.findIndex((r) => r.path === target.path);
        if (insertIdx < 0) return;
        if (target.position === "after") insertIdx += 1;
        const updated: RepoEntry = { ...payload.repo, groupId: target.groupId };
        withoutDragged.splice(insertIdx, 0, updated);
        await reorderRepos(
          withoutDragged.map((r) => ({ path: r.path, groupId: r.groupId ?? null })),
          true
        );
      } else if (target.kind === "group") {
        const updated: RepoEntry = { ...payload.repo, groupId: target.groupId };
        // Place at end of target group (or end of list if empty)
        let lastIdx = -1;
        for (let i = 0; i < withoutDragged.length; i++) {
          if (withoutDragged[i].groupId === target.groupId) lastIdx = i;
        }
        if (lastIdx >= 0) {
          withoutDragged.splice(lastIdx + 1, 0, updated);
        } else {
          withoutDragged.push(updated);
        }
        await reorderRepos(
          withoutDragged.map((r) => ({ path: r.path, groupId: r.groupId ?? null })),
          false
        );
      } else if (target.kind === "ungrouped") {
        const updated: RepoEntry = { ...payload.repo, groupId: null };
        withoutDragged.push(updated);
        await reorderRepos(
          withoutDragged.map((r) => ({ path: r.path, groupId: r.groupId ?? null })),
          false
        );
      }
    }
  };

  const resolveDropTarget = (payload: DragPayload, clientX: number, clientY: number): DropTarget | null => {
    const els = document.elementsFromPoint(clientX, clientY);
    if (payload.kind === "group") {
      for (const el of els) {
        const groupEl = (el as HTMLElement).closest?.("[data-dnd-group-id]") as HTMLElement | null;
        if (groupEl) {
          const gid = groupEl.getAttribute("data-dnd-group-id");
          if (!gid || gid === payload.group.id) return null;
          const rect = groupEl.getBoundingClientRect();
          const position = clientY < rect.top + rect.height / 2 ? "before" : "after";
          return { kind: "groupOrder", groupId: gid, position };
        }
      }
      return null;
    }

    // Repo drag hit-test: prioritize specific repo row, then group drop zone, then ungrouped drop zone
    for (const el of els) {
      const repoEl = (el as HTMLElement).closest?.("[data-dnd-repo-path]") as HTMLElement | null;
      if (repoEl) {
        const targetPath = repoEl.getAttribute("data-dnd-repo-path");
        const targetGroupRaw = repoEl.getAttribute("data-dnd-repo-group");
        if (!targetPath || targetPath === payload.repo.path) return null;
        const rect = repoEl.getBoundingClientRect();
        const position = clientY < rect.top + rect.height / 2 ? "before" : "after";
        return {
          kind: "repo",
          path: targetPath,
          groupId: targetGroupRaw || null,
          position,
        };
      }
      const groupDropEl = (el as HTMLElement).closest?.("[data-dnd-group-drop]") as HTMLElement | null;
      if (groupDropEl) {
        const gid = groupDropEl.getAttribute("data-dnd-group-drop");
        if (gid) return { kind: "group", groupId: gid };
      }
      const ungroupedEl = (el as HTMLElement).closest?.("[data-dnd-ungrouped-drop]") as HTMLElement | null;
      if (ungroupedEl) {
        return { kind: "ungrouped" };
      }
    }
    return null;
  };

  const startPointerDrag = (payload: DragPayload, e: PointerEvent) => {
    if (e.button !== 0) return;
    const targetNode = e.target as HTMLElement | null;
    if (targetNode?.closest("button, input")) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;
    let autoScrollRaf = 0;

    const stopAutoScroll = () => {
      if (autoScrollRaf) {
        cancelAnimationFrame(autoScrollRaf);
        autoScrollRaf = 0;
      }
    };

    const cleanup = () => {
      stopAutoScroll();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      document.body.style.userSelect = "";
      setDragging(null);
      setDropTarget(null);
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && active) {
        ev.preventDefault();
        ev.stopPropagation();
        cleanup();
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        active = true;
        document.body.style.userSelect = "none";
        setDragging(payload);
        setCtxMenu(null);
      }
      setDragPos({ x: ev.clientX, y: ev.clientY });
      setDropTarget(resolveDropTarget(payload, ev.clientX, ev.clientY));

      // Gentle auto-scroll near sidebar edges
      const scroller = props.scrollContainer?.();
      stopAutoScroll();
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const edge = 36;
        let delta = 0;
        if (ev.clientY < rect.top + edge) delta = -6;
        else if (ev.clientY > rect.bottom - edge) delta = 6;
        if (delta !== 0) {
          const step = () => {
            scroller.scrollTop += delta;
            setDropTarget(resolveDropTarget(payload, ev.clientX, ev.clientY));
            autoScrollRaf = requestAnimationFrame(step);
          };
          autoScrollRaf = requestAnimationFrame(step);
        }
      }
    };

    const onUp = () => {
      const wasActive = active;
      const finalTarget = dropTarget();
      cleanup();
      if (wasActive) {
        suppressClickUntil = Date.now() + 250;
        if (finalTarget) {
          void commitDrop(payload, finalTarget);
        }
      }
    };

    const onCancel = () => {
      cleanup();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown, true);
  };

  // --- Context Menu Builders ---
  const ctxHeader = (): ContextMenuHeader | undefined => {
    const m = ctxMenu();
    if (!m) return undefined;
    if (m.kind === "repo") {
      return { badge: t("badgeRepo"), title: m.repo.name };
    }
    return {
      badge: t("badgeGroup"),
      badgeColor: resolveGroupColor(m.group.color) ?? "var(--accent)",
      title: m.group.name,
    };
  };

  const ctxItems = (): ContextMenuEntry[] => {
    const m = ctxMenu();
    if (!m) return [];

    if (m.kind === "group") {
      const grp = m.group;
      const gList = groups();
      const idx = gList.findIndex((g) => g.id === grp.id);
      const colorSubmenu: ContextMenuEntry[] = [
        ...GROUP_COLOR_OPTIONS.map((opt) => ({
          kind: "item" as const,
          label: t(COLOR_I18N[opt.id]),
          swatchColor: opt.hex,
          checked: grp.color === opt.id,
          onSelect: () => void setRepoGroupColor(grp.id, opt.id),
        })),
        { kind: "separator" },
        {
          kind: "item",
          label: t("groupColorNone"),
          checked: !grp.color,
          onSelect: () => void setRepoGroupColor(grp.id, null),
        },
      ];

      return [
        {
          kind: "item",
          label: t("renameGroup"),
          icon: <Pencil size={13} class="opacity-80" />,
          onSelect: () => void handleRenameGroup(grp),
        },
        {
          kind: "submenu",
          label: t("groupColor"),
          icon: <Palette size={13} class="opacity-80" />,
          items: colorSubmenu,
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("openRepoIntoGroup"),
          icon: <FolderPlus size={13} style={{ color: "var(--accent)" }} />,
          onSelect: () => void handleOpenRepoIntoGroup(grp.id),
        },
        {
          kind: "item",
          label: t("scanIntoGroup"),
          icon: <FolderSearch size={13} class="opacity-80" />,
          onSelect: () => openScanModal(grp.id),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("moveUp"),
          icon: <ArrowUp size={13} class="opacity-75" />,
          disabled: idx <= 0,
          onSelect: () => void moveGroupStep(grp.id, -1),
        },
        {
          kind: "item",
          label: t("moveDown"),
          icon: <ArrowDown size={13} class="opacity-75" />,
          disabled: idx < 0 || idx >= gList.length - 1,
          onSelect: () => void moveGroupStep(grp.id, 1),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("expandAllGroups"),
          icon: <UnfoldHorizontal size={13} class="opacity-75" />,
          onSelect: () => void setAllRepoGroupsCollapsed(false),
        },
        {
          kind: "item",
          label: t("collapseAllGroups"),
          icon: <UnfoldHorizontal size={13} class="opacity-75" />,
          onSelect: () => void setAllRepoGroupsCollapsed(true),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("deleteGroup"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => void deleteRepoGroup(grp.id),
        },
      ];
    }

    // Repo context menu
    const repo = m.repo;
    const isCurrent = activeRepoPath() === repo.path;
    const sum = repoSummaries()[repo.path];
    const isMissing = !!sum && (!sum.exists || !sum.validRepo);

    const siblings = sortedAllRepos().filter(
      (r) => (r.groupId ?? null) === (repo.groupId ?? null)
    );
    const sibIdx = siblings.findIndex((r) => r.path === repo.path);

    const moveGroupItems: ContextMenuEntry[] = [
      {
        kind: "item",
        label: t("ungrouped"),
        checked: !repo.groupId,
        onSelect: () => void moveRepoToGroup(repo.path, null),
      },
      ...(groups().length > 0 ? [{ kind: "separator" as const }] : []),
      ...groups().map((g) => ({
        kind: "item" as const,
        label: g.name,
        swatchColor: resolveGroupColor(g.color),
        checked: repo.groupId === g.id,
        onSelect: () => void moveRepoToGroup(repo.path, g.id),
      })),
      { kind: "separator" },
      {
        kind: "item",
        label: t("newGroup"),
        icon: <Plus size={12.5} style={{ color: "var(--accent)" }} />,
        accent: true,
        onSelect: () => void handleCreateGroup(repo.path),
      },
    ];

    const entries: ContextMenuEntry[] = [];
    if (isMissing) {
      entries.push(
        {
          kind: "item",
          label: t("relocateRepo"),
          icon: <FolderInput size={13} style={{ color: "var(--warning)" }} />,
          accent: true,
          onSelect: () => void relocateRepository(repo.path),
        },
        { kind: "separator" }
      );
    } else {
      entries.push(
        ...buildRepoSyncMenuItems({
          isActiveRepo: isCurrent,
          beforeAction: isCurrent ? undefined : () => openPathAsTab(repo.path),
          showShortcuts: isCurrent,
        }),
        { kind: "separator" }
      );
    }

    entries.push(
      {
        kind: "item",
        label: repo.favorite ? t("removeFavorite") : t("addFavorite"),
        icon: (
          <Star
            size={13}
            style={repo.favorite ? { color: "var(--warning)" } : undefined}
            fill={repo.favorite ? "currentColor" : "none"}
          />
        ),
        onSelect: () => void toggleRepoFavorite(repo.path),
      },
      {
        kind: "submenu",
        label: t("moveToGroup"),
        icon: <FolderInput size={13} class="opacity-80" />,
        items: moveGroupItems,
      },
      {
        kind: "item",
        label: t("moveUp"),
        icon: <ArrowUp size={13} class="opacity-75" />,
        disabled: sibIdx <= 0,
        onSelect: () => void moveRepoStep(repo, -1),
      },
      {
        kind: "item",
        label: t("moveDown"),
        icon: <ArrowDown size={13} class="opacity-75" />,
        disabled: sibIdx < 0 || sibIdx >= siblings.length - 1,
        onSelect: () => void moveRepoStep(repo, 1),
      },
      { kind: "separator" },
      {
        kind: "item",
        label: t("revealInFinder"),
        icon: <FolderOpen size={13} class="opacity-80" />,
        disabled: isMissing,
        onSelect: () => void ipc.revealInFileManager(repo.path, null).catch(handleError),
      },
      {
        kind: "item",
        label: t("copyFullPath"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          void navigator.clipboard.writeText(repo.path);
          notify("info", `${t("copiedToClipboard")}: ${repo.path}`);
        },
      }
    );

    if (!isMissing) {
      entries.push({
        kind: "item",
        label: t("relocateRepo"),
        icon: <FolderInput size={13} class="opacity-75" />,
        onSelect: () => void relocateRepository(repo.path),
      });
    }

    entries.push(
      { kind: "separator" },
      {
        kind: "item",
        label: t("removeRepo"),
        icon: <Trash2 size={13} />,
        danger: true,
        onSelect: () => void confirmRemoveRepository(repo),
      }
    );

    return entries;
  };

  const sortOptions = (): { mode: RepoSortMode; label: string; icon: any }[] => [
    { mode: "manual", label: t("sortManual"), icon: <GripVertical size={12.5} /> },
    { mode: "nameAsc", label: t("sortNameAsc"), icon: <ArrowDownAZ size={12.5} /> },
    { mode: "nameDesc", label: t("sortNameDesc"), icon: <ArrowUpDown size={12.5} /> },
    { mode: "recent", label: t("sortRecent"), icon: <Clock size={12.5} /> },
    { mode: "status", label: t("sortStatus"), icon: <Flame size={12.5} /> },
  ];

  const renderRepoRow = (repo: RepoEntry, inFavoritesZone = false) => {
    const isActive = () => activeRepoPath() === repo.path;
    const isMenuTarget = () =>
      ctxMenu()?.kind === "repo" &&
      (ctxMenu() as Extract<RepoMenuState, { kind: "repo" }>).repo.path === repo.path;
    const sum = (): RepoSummary | undefined => repoSummaries()[repo.path];
    const isMissing = () => {
      const s = sum();
      return !!s && (!s.exists || !s.validRepo);
    };
    const isDraggedSelf = () =>
      dragging()?.kind === "repo" &&
      (dragging() as Extract<DragPayload, { kind: "repo" }>).repo.path === repo.path;

    const dropClass = () => {
      if (inFavoritesZone) return "";
      const dt = dropTarget();
      if (!dt || dt.kind !== "repo" || dt.path !== repo.path) return "";
      return dt.position === "before" ? "repo-drop-before" : "repo-drop-after";
    };

    const parentHint = () => duplicateParentMap().get(repo.path);
    const branchLabel = () => {
      const s = sum();
      if (!s) return null;
      if (!s.exists || !s.validRepo) return t("repoPathMissing");
      if (s.branch) return s.branch;
      if (s.detached && s.headShort) return `@${s.headShort}`;
      return null;
    };

    return (
      <div
        data-dnd-repo-path={inFavoritesZone ? undefined : repo.path}
        data-dnd-repo-group={inFavoritesZone ? undefined : (repo.groupId ?? "")}
        class={`group flex items-start gap-1.5 rounded-lg px-1.5 py-1 text-[12px] cursor-pointer select-none transition-colors hover:bg-black/5 dark:hover:bg-white/5 ${dropClass()}`}
        style={{
          background: isActive()
            ? "var(--accent-soft)"
            : isMenuTarget()
            ? "var(--glass-pill-hover)"
            : undefined,
          color: isActive() ? "var(--accent)" : "var(--text-primary)",
          "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
          opacity: isDraggedSelf() ? 0.38 : 1,
        }}
        onPointerDown={(e) => {
          if (!inFavoritesZone) {
            startPointerDrag({ kind: "repo", repo }, e);
          }
        }}
        onMouseDown={preventContextMenuSelection}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          window.getSelection()?.removeAllRanges();
          setCtxMenu({ kind: "repo", repo, x: e.clientX, y: e.clientY });
        }}
        onClick={() => void handleClickRepo(repo)}
        title={isMissing() ? `${t("repoPathMissing")}: ${repo.path}` : repo.path}
      >
        <div class="mt-[2px] flex shrink-0 items-center">
          <Show
            when={isMissing()}
            fallback={
              <FolderGit2
                size={13}
                class="shrink-0 opacity-80"
                style={isActive() ? { color: "var(--accent)" } : undefined}
              />
            }
          >
            <AlertTriangle size={13} class="shrink-0" style={{ color: "var(--danger)" }} />
          </Show>
        </div>

        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1 min-w-0">
            <span class="truncate font-medium leading-tight">{repo.name}</span>
            <Show when={parentHint()}>
              <span class="truncate text-[10px] text-[var(--text-muted)] opacity-75">
                · {parentHint()}
              </span>
            </Show>
          </div>
          <Show when={branchLabel()}>
            <div
              class="mt-[1px] flex items-center gap-1 text-[10px] leading-tight truncate"
              style={{
                color: isMissing() ? "var(--danger)" : "var(--text-muted)",
              }}
            >
              <Show when={!isMissing()}>
                <GitBranch size={9.5} class="shrink-0 opacity-70" />
              </Show>
              <span class="truncate">{branchLabel()}</span>
            </div>
          </Show>
        </div>

        {/* Status badges (default) & hover actions */}
        <div class="mt-[1px] flex shrink-0 items-center gap-1">
          <Show when={!isMissing() && sum()}>
            {(s) => (
              <div class="flex items-center gap-1 group-hover:hidden">
                <Show when={s().ahead > 0 || s().behind > 0}>
                  <span class="font-mono text-[9.5px] text-[var(--text-muted)]">
                    {s().ahead > 0 ? `↑${s().ahead}` : ""}
                    {s().behind > 0 ? `↓${s().behind}` : ""}
                  </span>
                </Show>
                <Show when={s().conflictCount > 0}>
                  <span
                    class="h-2 w-2 rounded-full shrink-0"
                    style={{ background: "var(--danger)" }}
                    title={`${s().conflictCount} ${t("conflicts")}`}
                  />
                </Show>
                <Show when={s().conflictCount === 0 && s().dirtyCount > 0}>
                  <span
                    class="rounded px-1 text-[9.5px] font-mono font-semibold leading-tight"
                    style={{
                      background: "var(--warning-soft)",
                      color: "var(--warning)",
                    }}
                    title={`${s().dirtyCount} ${t("changes")}`}
                  >
                    {s().dirtyCount}
                  </span>
                </Show>
              </div>
            )}
          </Show>

          <button
            type="button"
            class={`${
              repo.favorite ? "inline-flex" : "hidden group-hover:inline-flex"
            } items-center rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0`}
            style={{
              color: repo.favorite ? "var(--warning)" : "var(--text-muted)",
            }}
            title={repo.favorite ? t("removeFavorite") : t("addFavorite")}
            onClick={(e) => {
              e.stopPropagation();
              void toggleRepoFavorite(repo.path);
            }}
          >
            <Star size={11} fill={repo.favorite ? "currentColor" : "none"} />
          </button>

          <button
            type="button"
            class="hidden group-hover:inline-flex items-center rounded p-0.5 text-[var(--danger)] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
            title={t("removeRepo")}
            onClick={(e) => {
              e.stopPropagation();
              void confirmRemoveRepository(repo);
            }}
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div>
      {/* Section Header */}
      <div class={props.sectionBtnClass} onClick={() => setOpenRepos((v) => !v)}>
        <span class="flex items-center gap-1 min-w-0">
          <ChevronRight size={12} class={`chevron-rot shrink-0 ${openRepos() ? "open" : ""}`} />
          <span class="truncate">
            {t("repos")} (
            {isFiltering()
              ? `${filteredRepos().length}/${repos().length}`
              : repos().length}
            )
          </span>
        </span>
        <div class="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            class={`rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${
              searchOpen() || isFiltering() ? "text-[var(--accent)]" : ""
            }`}
            title={t("filterRepos")}
            onClick={(e) => {
              e.stopPropagation();
              setOpenRepos(true);
              const next = !searchOpen();
              setSearchOpen(next);
              if (next) {
                requestAnimationFrame(() => searchInputRef?.focus());
              }
            }}
          >
            <Search size={11.5} />
          </button>
          <button
            ref={sortBtnRef}
            type="button"
            class={`rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${
              sortMode() !== "manual" ? "text-[var(--accent)]" : ""
            }`}
            title={t("sortRepos")}
            onClick={toggleSortMenu}
          >
            <ArrowUpDown size={11.5} />
          </button>
          <button
            type="button"
            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
            title={t("newGroup")}
            onClick={(e) => {
              e.stopPropagation();
              setOpenRepos(true);
              void handleCreateGroup();
            }}
          >
            <FolderPlus size={11.5} />
          </button>
          <button
            type="button"
            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
            title={t("scanFolderImport")}
            onClick={(e) => {
              e.stopPropagation();
              openScanModal(null);
            }}
          >
            <FolderSearch size={11.5} />
          </button>
          <Show when={repos().length > 0}>
            <button
              type="button"
              class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
              title={t("refreshAllRepoStatuses")}
              onClick={(e) => {
                e.stopPropagation();
                void refreshRepoSummaries();
              }}
            >
              <RefreshCw size={11} class={repoSummariesLoading() ? "animate-spin" : ""} />
            </button>
          </Show>
        </div>
      </div>

      {/* Sort Popover */}
      <Show when={sortMenuOpen()}>
        <Portal>
          <div
            ref={sortMenuRef}
            class="glass-context-menu glass-float rounded-xl p-1.5 w-[186px] select-none"
            style={{
              position: "fixed",
              "z-index": 75,
              top: `${sortMenuPos().top}px`,
              left: `${sortMenuPos().left}px`,
            }}
          >
            <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              {t("sortRepos")}
            </div>
            <div class="glass-context-sep !mt-0.5" />
            <For each={sortOptions()}>
              {(opt) => (
                <button
                  type="button"
                  class="glass-context-item"
                  onClick={() => {
                    setSortMenuOpen(false);
                    void setRepoSortMode(opt.mode);
                  }}
                >
                  <span class="shrink-0 opacity-75">{opt.icon}</span>
                  <span class="truncate flex-1">{opt.label}</span>
                  <Show when={sortMode() === opt.mode}>
                    <Check size={12} style={{ color: "var(--accent)" }} />
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Portal>
      </Show>

      <Show when={openRepos()}>
        <div class="accordion-enter mt-1 space-y-1.5">
          {/* Search & Quick Filter Bar */}
          <Show when={showSearchBar() && repos().length > 0}>
            <div class="space-y-1 px-0.5">
              <div class="relative flex items-center">
                <Search
                  size={11.5}
                  class="pointer-events-none absolute left-2 text-[var(--text-muted)] opacity-75"
                />
                <input
                  ref={searchInputRef}
                  class="glass-input w-full !py-1 !pl-6.5 !pr-6 text-[11px]"
                  placeholder={t("repoSearchPlaceholder")}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={searchQuery()}
                  onInput={(e) => setSearchQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setSearchQuery("");
                      setSearchOpen(false);
                    }
                  }}
                />
                <Show when={searchQuery().length > 0}>
                  <button
                    type="button"
                    class="absolute right-1.5 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    onClick={() => setSearchQuery("")}
                  >
                    <X size={11} />
                  </button>
                </Show>
              </div>

              <div class="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: "all" as const, label: t("filterAll"), count: filterCounts().total },
                    { id: "favorites" as const, label: t("favorites"), count: filterCounts().favorites },
                    { id: "dirty" as const, label: t("filterDirty"), count: filterCounts().dirty },
                    { id: "sync" as const, label: t("filterSync"), count: filterCounts().sync },
                    ...(filterCounts().missing > 0
                      ? [{ id: "missing" as const, label: t("filterMissing"), count: filterCounts().missing }]
                      : []),
                  ] as const
                ).map((pill) => {
                  const active = () => quickFilter() === pill.id;
                  const isMissingPill = pill.id === "missing";
                  return (
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-full px-2 py-[2px] text-[10px] font-medium transition-colors cursor-pointer"
                      style={{
                        background: active()
                          ? isMissingPill
                            ? "var(--danger-soft)"
                            : "var(--accent-soft)"
                          : "var(--glass-pill-bg)",
                        color: active()
                          ? isMissingPill
                            ? "var(--danger)"
                            : "var(--accent)"
                          : "var(--text-secondary)",
                      }}
                      onClick={() => setQuickFilter(pill.id)}
                    >
                      <span>{pill.label}</span>
                      <Show when={pill.id !== "all" && pill.count > 0}>
                        <span class="font-mono text-[9.5px] opacity-80">{pill.count}</span>
                      </Show>
                    </button>
                  );
                })}
              </div>
            </div>
          </Show>

          {/* Empty / No Match States */}
          <Show when={workspaceReady() && repos().length === 0}>
            <div class="rounded-xl px-2.5 py-3 text-center text-[11px] text-[var(--text-muted)]">
              <div>{t("noReposYet")}</div>
              <button
                type="button"
                class="mt-1.5 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                style={{ color: "var(--accent)" }}
                onClick={() => openScanModal(null)}
              >
                <FolderSearch size={12} />
                <span>{t("scanFolderImport")}</span>
              </button>
            </div>
          </Show>

          <Show when={repos().length > 0 && filteredRepos().length === 0}>
            <div class="rounded-xl px-2 py-3 text-center text-[11px] text-[var(--text-muted)]">
              <div>{t("noMatchingRepos")}</div>
              <button
                type="button"
                class="mt-1 text-[11px] font-medium hover:underline cursor-pointer"
                style={{ color: "var(--accent)" }}
                onClick={() => {
                  setSearchQuery("");
                  setQuickFilter("all");
                }}
              >
                {t("clearFilters")}
              </button>
            </div>
          </Show>

          {/* Pinned Favorites Section */}
          <Show when={favoriteRepos().length > 0 && quickFilter() !== "favorites"}>
            <div class="space-y-0.5">
              <button
                type="button"
                class="flex w-full items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                onClick={() =>
                  updateLayout("favoritesCollapsed", !layout.favoritesCollapsed, true)
                }
              >
                <ChevronRight
                  size={11}
                  class={`chevron-rot ${!layout.favoritesCollapsed || isFiltering() ? "open" : ""}`}
                />
                <Star size={10.5} style={{ color: "var(--warning)" }} fill="currentColor" />
                <span class="truncate">{t("favorites")}</span>
                <span class="ml-auto font-mono text-[10px] opacity-65">
                  {favoriteRepos().length}
                </span>
              </button>
              <Show when={!layout.favoritesCollapsed || isFiltering()}>
                <div class="space-y-0.5 pl-1">
                  <For each={favoriteRepos()}>{(repo) => renderRepoRow(repo, true)}</For>
                </div>
              </Show>
            </div>
          </Show>

          {/* Flat mode when no groups exist */}
          <Show when={groups().length === 0 && filteredRepos().length > 0}>
            <div class="space-y-0.5">
              <For each={filteredRepos()}>{(repo) => renderRepoRow(repo, false)}</For>
            </div>
          </Show>

          {/* Grouped mode */}
          <Show when={groups().length > 0 && (!isFiltering() || filteredRepos().length > 0)}>
            <div class="space-y-1">
              <For each={groups()}>
                {(grp) => {
                  const items = () => reposByGroup().get(grp.id) ?? [];
                  // Hide empty groups when actively searching/filtering unless dragging
                  const visible = () => !isFiltering() || items().length > 0 || dragging() !== null;
                  const expanded = () => !grp.collapsed || isFiltering();
                  const colorHex = () => resolveGroupColor(grp.color);
                  const health = () => groupHealthMap().get(grp.id);
                  const isMenuTarget = () =>
                    ctxMenu()?.kind === "group" &&
                    (ctxMenu() as Extract<RepoMenuState, { kind: "group" }>).group.id === grp.id;
                  const isDraggedSelf = () =>
                    dragging()?.kind === "group" &&
                    (dragging() as Extract<DragPayload, { kind: "group" }>).group.id === grp.id;
                  const headerDropClass = () => {
                    const dt = dropTarget();
                    if (!dt) return "";
                    if (dt.kind === "group" && dt.groupId === grp.id) return "repo-drop-into";
                    if (dt.kind === "groupOrder" && dt.groupId === grp.id) {
                      return dt.position === "before" ? "repo-drop-before" : "repo-drop-after";
                    }
                    return "";
                  };

                  return (
                    <Show when={visible()}>
                      <div
                        data-dnd-group-id={grp.id}
                        style={{ opacity: isDraggedSelf() ? 0.4 : 1 }}
                      >
                        <div
                          data-dnd-group-drop={grp.id}
                          class={`group/grp flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer select-none transition-colors ${headerDropClass()}`}
                          style={{
                            background: isMenuTarget() ? "var(--glass-pill-hover)" : undefined,
                            "box-shadow": isMenuTarget()
                              ? "inset 0 0 0 1px var(--accent)"
                              : undefined,
                          }}
                          onPointerDown={(e) => startPointerDrag({ kind: "group", group: grp }, e)}
                          onMouseDown={preventContextMenuSelection}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            window.getSelection()?.removeAllRanges();
                            setCtxMenu({ kind: "group", group: grp, x: e.clientX, y: e.clientY });
                          }}
                          onClick={() => {
                            if (Date.now() < suppressClickUntil) return;
                            void toggleRepoGroupCollapsed(grp.id);
                          }}
                        >
                          <ChevronRight
                            size={11}
                            class={`chevron-rot shrink-0 opacity-70 ${expanded() ? "open" : ""}`}
                          />
                          <Show when={colorHex()}>
                            <span
                              class="repo-group-dot shrink-0"
                              style={{ background: colorHex() }}
                            />
                          </Show>
                          <span class="truncate flex-1">{grp.name}</span>

                          {/* Collapsed group aggregate health dot */}
                          <Show when={!expanded() && health()}>
                            {(h) => (
                              <Show when={h().missing || h().dirty}>
                                <span
                                  class="h-1.5 w-1.5 rounded-full shrink-0"
                                  style={{
                                    background: h().missing ? "var(--danger)" : "var(--warning)",
                                  }}
                                />
                              </Show>
                            )}
                          </Show>

                          <span class="font-mono text-[10px] text-[var(--text-muted)] opacity-70 group-hover/grp:hidden">
                            {items().length}
                          </span>
                          <div class="hidden group-hover/grp:flex items-center gap-0.5">
                            <button
                              type="button"
                              class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                              title={t("openRepoIntoGroup")}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenRepoIntoGroup(grp.id);
                              }}
                            >
                              <Plus size={10.5} />
                            </button>
                            <button
                              type="button"
                              class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                              title={t("renameGroup")}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleRenameGroup(grp);
                              }}
                            >
                              <Pencil size={10} />
                            </button>
                          </div>
                        </div>

                        <Show when={expanded()}>
                          <div
                            data-dnd-group-drop={grp.id}
                            class={`mt-0.5 space-y-0.5 pl-2 ${
                              items().length === 0 ? "min-h-[22px]" : ""
                            }`}
                          >
                            <Show
                              when={items().length > 0}
                              fallback={
                                <div class="rounded-lg px-2 py-1 text-[10.5px] italic text-[var(--text-muted)] opacity-70">
                                  {t("emptyGroupDropHint")}
                                </div>
                              }
                            >
                              <For each={items()}>{(repo) => renderRepoRow(repo, false)}</For>
                            </Show>
                          </div>
                        </Show>
                      </div>
                    </Show>
                  );
                }}
              </For>

              {/* Ungrouped section (shown if there are ungrouped repos OR while dragging a repo) */}
              <Show
                when={
                  (reposByGroup().get(null)?.length ?? 0) > 0 ||
                  dragging()?.kind === "repo"
                }
              >
                <div>
                  <div
                    data-dnd-ungrouped-drop="true"
                    class={`flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer select-none transition-colors ${
                      dropTarget()?.kind === "ungrouped" ? "repo-drop-into" : ""
                    }`}
                    onClick={() =>
                      updateLayout("ungroupedCollapsed", !layout.ungroupedCollapsed, true)
                    }
                  >
                    <ChevronRight
                      size={11}
                      class={`chevron-rot shrink-0 opacity-70 ${
                        !layout.ungroupedCollapsed || isFiltering() ? "open" : ""
                      }`}
                    />
                    <span class="truncate flex-1">{t("ungrouped")}</span>
                    <span class="font-mono text-[10px] opacity-65">
                      {reposByGroup().get(null)?.length ?? 0}
                    </span>
                  </div>
                  <Show when={!layout.ungroupedCollapsed || isFiltering()}>
                    <div
                      data-dnd-ungrouped-drop="true"
                      class="mt-0.5 space-y-0.5 pl-2 min-h-[12px]"
                    >
                      <For each={reposByGroup().get(null) ?? []}>
                        {(repo) => renderRepoRow(repo, false)}
                      </For>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>
        </div>
      </Show>

      {/* Dragging Ghost Pill */}
      <Show when={dragging()}>
        {(d) => (
          <Portal>
            <div
              class="repo-drag-ghost glass-float flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[12px] font-medium"
              style={{
                left: `${dragPos().x}px`,
                top: `${dragPos().y}px`,
              }}
            >
              <Show
                when={d().kind === "repo"}
                fallback={
                  <>
                    <Show
                      when={resolveGroupColor(
                        (d() as Extract<DragPayload, { kind: "group" }>).group.color
                      )}
                    >
                      {(hex) => (
                        <span class="repo-group-dot" style={{ background: hex() }} />
                      )}
                    </Show>
                    <span>{(d() as Extract<DragPayload, { kind: "group" }>).group.name}</span>
                  </>
                }
              >
                <FolderGit2 size={13} style={{ color: "var(--accent)" }} />
                <span>{(d() as Extract<DragPayload, { kind: "repo" }>).repo.name}</span>
              </Show>
            </div>
          </Portal>
        )}
      </Show>

      <ContextMenu
        open={ctxMenu() !== null}
        x={ctxMenu()?.x ?? 0}
        y={ctxMenu()?.y ?? 0}
        header={ctxHeader()}
        items={ctxItems()}
        onClose={() => setCtxMenu(null)}
      />
    </div>
  );
}

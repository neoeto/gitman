import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  Archive,
  Boxes,
  Check,
  ChevronRight,
  Cloud,
  CloudDownload,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCompareArrows,
  GitMerge,
  Globe,
  History,
  Layers,
  Link2,
  Lock,
  PanelLeftClose,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import type { RefItem, RemoteInfo, StashItem, SubmoduleInfo } from "@/lib/types";
import {
  activeRepoPath,
  busyTask,
  fetchActiveRepo,
  handleError,
  notify,
  openCommitCompare,
  openCompareWithRemote,
  openPathAsTab,
  refreshAllActiveRepo,
  refs,
  remotes,
  repos,
  repoStatus,
  resolveRemoteRefForLocal,
  runRemoteWithAuth,
  runWithProgress,
  setActiveView,
  setAddSubmoduleModalOpen,
  setAddWtModalOpen,
  setCloneModalOpen,
  setHistoryScope,
  setRebaseModalOnto,
  setRemotesModal,
  setSidebarCollapsed,
  setStashPreviewTarget,
  stashes,
  submodules,
  t,
  tabs,
  worktrees,
} from "@/stores/appStore";
import {
  ContextMenu,
  type ContextMenuEntry,
  type ContextMenuHeader,
  preventContextMenuSelection,
} from "@/components/common/ContextMenu";
import { ResizeHandle } from "@/components/common/ResizeHandle";
import { buildRepoSyncMenuItems } from "@/components/common/repoContextItems";
import { RepoListSection } from "@/components/layout/RepoListSection";
import { confirmDialog, promptDialog } from "@/stores/dialogStore";
import {
  clampNumber,
  LAYOUT_LIMITS,
  layout,
  persistLayout,
  resetLayoutKey,
  updateLayout,
} from "@/stores/layoutStore";

function HighlightMatch(props: { text: string; query: string; onAccentBg?: boolean }) {
  const segments = createMemo(() => {
    const text = props.text;
    const q = props.query.trim();
    if (!q) return [{ text, match: false }];
    const lowerText = text.toLowerCase();
    const lowerQ = q.toLowerCase();
    const parts: { text: string; match: boolean }[] = [];
    let idx = 0;
    while (idx < text.length) {
      const found = lowerText.indexOf(lowerQ, idx);
      if (found === -1) {
        parts.push({ text: text.slice(idx), match: false });
        break;
      }
      if (found > idx) {
        parts.push({ text: text.slice(idx, found), match: false });
      }
      parts.push({ text: text.slice(found, found + q.length), match: true });
      idx = found + q.length;
    }
    return parts;
  });

  return (
    <For each={segments()}>
      {(part) =>
        part.match ? (
          <mark
            class="rounded-[3px] px-[1px] font-semibold"
            style={{
              background: props.onAccentBg ? "var(--warning-soft)" : "var(--accent-soft)",
              color: props.onAccentBg ? "inherit" : "var(--accent)",
            }}
          >
            {part.text}
          </mark>
        ) : (
          <>{part.text}</>
        )
      }
    </For>
  );
}

function RefSectionSearchBar(props: {
  value: string;
  placeholder: string;
  clearTitle: string;
  inputRef?: (el: HTMLInputElement) => void;
  onInput: (value: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  return (
    <div class="px-1 pt-0.5 pb-1">
      <div class="relative flex items-center">
        <Search
          size={11.5}
          class="pointer-events-none absolute left-2 text-[var(--text-muted)]"
        />
        <input
          ref={(el) => props.inputRef?.(el)}
          class="glass-input w-full !py-1 !pl-6.5 !pr-6 text-[11px]"
          placeholder={props.placeholder}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          autocorrect="off"
          value={props.value}
          onInput={(e) => props.onInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (props.value.length > 0) {
                props.onClear();
              } else {
                props.onClose();
              }
            }
          }}
        />
        <Show when={props.value.length > 0}>
          <button
            type="button"
            class="absolute right-1.5 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            title={props.clearTitle}
            onClick={(e) => {
              e.stopPropagation();
              props.onClear();
            }}
          >
            <X size={11} />
          </button>
        </Show>
      </div>
    </div>
  );
}

export function Sidebar() {
  let asideRef: HTMLElement | undefined;
  let reposBlockRef: HTMLDivElement | undefined;
  let reposScrollRef: HTMLDivElement | undefined;
  let reposDragStartHeight = 240;
  const [openRepos, setOpenRepos] = createSignal(true);
  const [openWt, setOpenWt] = createSignal(true);
  const [openLocal, setOpenLocal] = createSignal(true);
  const [openRemote, setOpenRemote] = createSignal(false);
  const [openTags, setOpenTags] = createSignal(false);
  const [openStashes, setOpenStashes] = createSignal(false);
  const [openSubmodules, setOpenSubmodules] = createSignal(false);
  const [openRemotes, setOpenRemotes] = createSignal(false);
  const [newBranchName, setNewBranchName] = createSignal<string | null>(null);
  const [newTagName, setNewTagName] = createSignal<string | null>(null);
  const [newStashMsg, setNewStashMsg] = createSignal<string | null>(null);
  const [stashSearchOpen, setStashSearchOpen] = createSignal(false);
  const [stashSearchQuery, setStashSearchQuery] = createSignal("");
  const [localSearchOpen, setLocalSearchOpen] = createSignal(false);
  const [localSearchQuery, setLocalSearchQuery] = createSignal("");
  const [remoteSearchOpen, setRemoteSearchOpen] = createSignal(false);
  const [remoteSearchQuery, setRemoteSearchQuery] = createSignal("");
  const [tagSearchOpen, setTagSearchOpen] = createSignal(false);
  const [tagSearchQuery, setTagSearchQuery] = createSignal("");

  let localSearchInputRef: HTMLInputElement | undefined;
  let remoteSearchInputRef: HTMLInputElement | undefined;
  let tagSearchInputRef: HTMLInputElement | undefined;
  let stashSearchInputRef: HTMLInputElement | undefined;
  let newBranchInputRef: HTMLInputElement | undefined;
  let newTagInputRef: HTMLInputElement | undefined;
  let newStashInputRef: HTMLInputElement | undefined;

  createEffect(() => {
    activeRepoPath();
    setLocalSearchOpen(false);
    setLocalSearchQuery("");
    setRemoteSearchOpen(false);
    setRemoteSearchQuery("");
    setTagSearchOpen(false);
    setTagSearchQuery("");
    setStashSearchOpen(false);
    setStashSearchQuery("");
  });

  const toggleRefSearch = (
    isOpen: boolean,
    setOpen: (v: boolean) => void,
    setQuery: (v: string) => void,
    setSectionOpen: (v: boolean) => void,
    focusInput: () => void
  ) => {
    if (isOpen) {
      setOpen(false);
      setQuery("");
    } else {
      setSectionOpen(true);
      setOpen(true);
      requestAnimationFrame(focusInput);
    }
  };

  const filteredStashes = createMemo(() => {
    const q = stashSearchQuery().trim().toLowerCase();
    if (!q) return stashes();
    return stashes().filter(
      (s) => s.message.toLowerCase().includes(q) || s.refName.toLowerCase().includes(q)
    );
  });

  type SidebarMenuState =
    | { kind: "ref"; refItem: RefItem; x: number; y: number }
    | { kind: "stash"; stash: StashItem; x: number; y: number }
    | { kind: "submodule"; sub: SubmoduleInfo; x: number; y: number }
    | { kind: "remote"; remote: RemoteInfo; x: number; y: number };

  const [sidebarMenu, setSidebarMenu] = createSignal<SidebarMenuState | null>(null);

  const localRefs = createMemo(() =>
    refs()
      .filter((r) => r.kind === "local")
      .sort((a, b) => Number(b.isHead) - Number(a.isHead))
  );
  const remoteRefs = createMemo(() => refs().filter((r) => r.kind === "remote"));
  const tagRefs = createMemo(() => refs().filter((r) => r.kind === "tag"));

  const filteredLocalRefs = createMemo(() => {
    const q = localSearchQuery().trim().toLowerCase();
    if (!q) return localRefs();
    return localRefs().filter((r) => r.name.toLowerCase().includes(q));
  });
  const filteredRemoteRefs = createMemo(() => {
    const q = remoteSearchQuery().trim().toLowerCase();
    if (!q) return remoteRefs();
    return remoteRefs().filter((r) => r.name.toLowerCase().includes(q));
  });
  const filteredTagRefs = createMemo(() => {
    const q = tagSearchQuery().trim().toLowerCase();
    if (!q) return tagRefs();
    return tagRefs().filter((r) => r.name.toLowerCase().includes(q));
  });

  const activeRepoMeta = createMemo(() => {
    const p = activeRepoPath();
    if (!p) return null;
    const tab = tabs().find((item) => item.path === p);
    const repo = repos().find((item) => item.path === p);
    const st = repoStatus();
    const fallbackName = p.split(/[\\/]/).filter(Boolean).pop() || p;
    return {
      path: p,
      name: tab?.label || repo?.name || fallbackName,
      isWorktree: !!tab?.isWorktree,
      branch: st?.branch || null,
    };
  });

  const clampReposHeight = (next: number) => {
    const totalH = asideRef?.clientHeight ?? window.innerHeight;
    const dynamicMax = Math.min(
      LAYOUT_LIMITS.sidebarReposHeight.max,
      Math.max(LAYOUT_LIMITS.sidebarReposHeight.min, totalH - 160)
    );
    return Math.round(
      clampNumber(next, LAYOUT_LIMITS.sidebarReposHeight.min, dynamicMax)
    );
  };

  const handleOpenRepo = async () => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      await openPathAsTab(selected);
    }
  };

  const handleCheckout = async (r: RefItem) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      await ipc.checkoutBranch(p, r.name, r.kind === "remote");
      notify("success", t("switchedToBranch", { name: r.name }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleDeleteBranch = async (r: RefItem, force = false) => {
    const p = activeRepoPath();
    if (!p) return;
    const isRemote = r.kind === "remote";
    const ok = await confirmDialog({
      title: isRemote ? t("deleteRemoteBranch") : t("deleteBranchConfirmTitle"),
      description: isRemote
        ? t("deleteRemoteBranchConfirmDesc")
        : force
        ? t("forceDeleteBranchConfirmDesc")
        : t("deleteBranchConfirmDesc"),
      detail: r.name,
      confirmLabel: isRemote
        ? t("deleteRemoteBranch")
        : force
        ? t("forceDeleteBranch")
        : t("deleteBranch"),
      danger: true,
    });
    if (!ok) return;
    try {
      await ipc.deleteBranch(p, r.name, force, isRemote);
      notify("success", t("deletedBranchToast", { name: r.name }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleRenameBranch = async (r: RefItem) => {
    const p = activeRepoPath();
    if (!p) return;
    const nextName = await promptDialog({
      title: t("renameBranchTitle"),
      detail: r.name,
      label: t("newBranchNameLabel"),
      placeholder: t("renameBranchPlaceholder"),
      defaultValue: r.name,
      confirmLabel: t("save"),
    });
    if (!nextName?.trim() || nextName.trim() === r.name) return;
    try {
      await ipc.renameBranch(p, r.name, nextName.trim());
      notify("success", `${r.name} → ${nextName.trim()}`);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleCreateBranchFromRef = async (startRef: string) => {
    const p = activeRepoPath();
    if (!p) return;
    const name = await promptDialog({
      title: t("newBranchDialogTitle"),
      detail: startRef,
      label: t("newBranchNameLabel"),
      placeholder: t("newBranchNamePlaceholder"),
      confirmLabel: t("createBranch"),
    });
    if (!name?.trim()) return;
    try {
      await ipc.createBranch(p, name.trim(), startRef, true);
      notify("success", t("createdSwitchedBranch", { name: name.trim() }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleRebaseOntoRef = async (target: string) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const msg = await ipc.rebaseOnto(p, target);
      notify("info", msg || t("rebasedOntoToast", { target }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleDeleteTag = async (tagName: string) => {
    const p = activeRepoPath();
    if (!p) return;
    const ok = await confirmDialog({
      title: t("deleteTagConfirmTitle"),
      description: t("deleteTagConfirmDesc"),
      detail: tagName,
      confirmLabel: t("deleteTag"),
      danger: true,
    });
    if (!ok) return;
    try {
      await ipc.deleteTag(p, tagName);
      notify("success", t("deletedTagToast", { name: tagName }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleDropStash = async (st: StashItem) => {
    const p = activeRepoPath();
    if (!p) return;
    const ok = await confirmDialog({
      title: t("dropStashConfirmTitle"),
      description: t("dropStashConfirmDesc"),
      detail: `${st.refName}: ${st.message}`,
      confirmLabel: t("dropStash"),
      danger: true,
    });
    if (!ok) return;
    try {
      await ipc.dropStash(p, st.refName);
      notify("success", t("droppedStashToast", { ref: st.refName }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleStashToBranch = async (st: StashItem) => {
    const p = activeRepoPath();
    if (!p) return;
    const name = await promptDialog({
      title: t("stashToBranch"),
      detail: `${st.refName}: ${st.message}`,
      label: t("newBranchNameLabel"),
      placeholder: t("newBranchNamePlaceholder"),
      confirmLabel: t("createBranch"),
    });
    if (!name?.trim()) return;
    try {
      await ipc.stashToBranch(p, name.trim(), st.refName);
      notify("success", t("createdBranchFromStash", { name: name.trim(), ref: st.refName }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleUpdateSubmodules = (sub?: SubmoduleInfo, remote = false) => {
    const p = activeRepoPath();
    if (!p) return;
    const label = sub
      ? `${remote ? t("submoduleUpdateRemote") : t("submoduleUpdate")} (${sub.path})`
      : t("submoduleUpdateAll");
    void runWithProgress(label, (jobId, push) =>
      ipc.updateSubmodules(jobId, p, sub?.path ?? null, true, true, remote, push)
    );
  };

  const handleSyncSubmodules = async (sub?: SubmoduleInfo) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const msg = await ipc.syncSubmodules(p, sub?.path ?? null, true);
      notify("success", msg || t("submoduleSynced"));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleDeinitSubmodule = async (sub: SubmoduleInfo) => {
    const p = activeRepoPath();
    if (!p) return;
    const ok = await confirmDialog({
      title: t("submoduleDeinitConfirmTitle"),
      description: t("submoduleDeinitConfirmDesc"),
      detail: sub.path,
      confirmLabel: t("submoduleDeinit"),
      danger: true,
    });
    if (!ok) return;
    try {
      await ipc.deinitSubmodule(p, sub.path, true);
      notify("success", t("deinitializedSubmodule", { path: sub.path }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const openSidebarContextMenu = (state: SidebarMenuState, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.getSelection()?.removeAllRanges();
    setSidebarMenu(state);
  };

  const sidebarMenuHeader = (): ContextMenuHeader | undefined => {
    const m = sidebarMenu();
    if (!m) return undefined;
    if (m.kind === "stash") {
      return { badge: m.stash.refName, title: m.stash.message };
    }
    if (m.kind === "submodule") {
      const badgeColor =
        m.sub.state === "conflict"
          ? "var(--danger)"
          : m.sub.state === "modified" || m.sub.state === "uninitialized"
          ? "var(--warning)"
          : "var(--accent)";
      return { badge: t("badgeSubmodule"), badgeColor, title: m.sub.path };
    }
    if (m.kind === "remote") {
      return { badge: t("badgeRemote"), badgeColor: "var(--purple)", title: m.remote.name };
    }
    const r = m.refItem;
    return {
      badge: r.kind === "tag" ? t("badgeTag") : r.kind === "remote" ? t("badgeRemote") : r.isHead ? "HEAD" : t("badgeBranch"),
      badgeColor: r.kind === "tag" ? "var(--warning)" : r.kind === "remote" ? "var(--purple)" : "var(--accent)",
      title: r.name,
    };
  };

  const buildSidebarMenuItems = (): ContextMenuEntry[] => {
    const m = sidebarMenu();
    const p = activeRepoPath();
    if (!m || !p) return [];

    if (m.kind === "remote") {
      const rem = m.remote;
      return [
        {
          kind: "item",
          label: t("fetchRemote"),
          icon: <CloudDownload size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          disabled: !!busyTask(),
          onSelect: () => void fetchActiveRepo(rem.name),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("editRemote"),
          icon: <Pencil size={13} class="opacity-75" />,
          onSelect: () => setRemotesModal({ mode: "edit", remoteName: rem.name }),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("deleteRemote"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => setRemotesModal({ mode: "delete", remoteName: rem.name }),
        },
      ];
    }

    if (m.kind === "stash") {
      const st = m.stash;
      return [
        {
          kind: "item",
          label: t("previewStash"),
          icon: <Eye size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: () => setStashPreviewTarget(st),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("popStash"),
          icon: <Play size={13} class="opacity-75" />,
          onSelect: async () => {
            await ipc.applyStash(p, st.refName, true).catch(handleError);
            await refreshAllActiveRepo();
          },
        },
        {
          kind: "item",
          label: t("applyStash"),
          icon: <Check size={13} class="opacity-75" />,
          onSelect: async () => {
            await ipc.applyStash(p, st.refName, false).catch(handleError);
            await refreshAllActiveRepo();
          },
        },
        {
          kind: "item",
          label: t("stashToBranch"),
          icon: <GitBranch size={13} class="opacity-75" />,
          onSelect: () => void handleStashToBranch(st),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("copyStashRef"),
          icon: <Copy size={13} class="opacity-75" />,
          onSelect: () => {
            void navigator.clipboard.writeText(st.refName);
            notify("info", `${t("copiedToClipboard")}: ${st.refName}`);
          },
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("dropStash"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => void handleDropStash(st),
        },
      ];
    }

    if (m.kind === "submodule") {
      const sub = m.sub;
      const items: ContextMenuEntry[] = [];
      if (sub.initialized) {
        items.push({
          kind: "item",
          label: t("submoduleOpenInTab"),
          icon: <ExternalLink size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: () => void openPathAsTab(sub.fullPath),
        });
      }
      items.push(
        {
          kind: "item",
          label: t("submoduleUpdate"),
          icon: <Download size={13} style={{ color: !sub.initialized ? "var(--accent)" : undefined }} />,
          accent: !sub.initialized,
          disabled: !!busyTask(),
          onSelect: () => handleUpdateSubmodules(sub, false),
        },
        {
          kind: "item",
          label: t("submoduleUpdateRemote"),
          icon: <RefreshCw size={13} class="opacity-75" />,
          disabled: !!busyTask(),
          onSelect: () => handleUpdateSubmodules(sub, true),
        },
        {
          kind: "item",
          label: t("submoduleSync"),
          icon: <Link2 size={13} class="opacity-75" />,
          onSelect: () => void handleSyncSubmodules(sub),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("revealInFinder"),
          icon: <FolderOpen size={13} class="opacity-75" />,
          onSelect: () => void ipc.revealInFileManager(p, sub.path).catch(handleError),
        },
        {
          kind: "item",
          label: t("copyFullPath"),
          icon: <Copy size={13} class="opacity-75" />,
          onSelect: () => {
            void navigator.clipboard.writeText(sub.fullPath);
            notify("info", `${t("copiedToClipboard")}: ${sub.fullPath}`);
          },
        }
      );
      if (sub.url) {
        const subUrl = sub.url;
        items.push({
          kind: "item",
          label: t("submoduleCopyUrl"),
          icon: <Copy size={13} class="opacity-75" />,
          onSelect: () => {
            void navigator.clipboard.writeText(subUrl);
            notify("info", `${t("copiedToClipboard")}: ${subUrl}`);
          },
        });
      }
      if (sub.initialized) {
        items.push(
          { kind: "separator" },
          {
            kind: "item",
            label: t("submoduleDeinit"),
            icon: <Trash2 size={13} />,
            danger: true,
            onSelect: () => void handleDeinitSubmodule(sub),
          }
        );
      }
      return items;
    }

    const r = m.refItem;

    if (r.kind === "tag") {
      const defaultRemote = remotes().find((x) => x.name === "origin")?.name ?? remotes()[0]?.name ?? null;
      const items: ContextMenuEntry[] = [
        {
          kind: "item",
          label: t("viewInHistory"),
          icon: <History size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: () => {
            setHistoryScope(r.name);
            setActiveView("history");
          },
        },
        {
          kind: "item",
          label: t("compareWithHead"),
          icon: <GitCompareArrows size={13} class="opacity-75" />,
          onSelect: () => openCommitCompare(r.name, "HEAD", "three-dot"),
        },
        {
          kind: "item",
          label: t("newBranchFromHere"),
          icon: <GitBranch size={13} class="opacity-75" />,
          onSelect: () => void handleCreateBranchFromRef(r.name),
        },
      ];
      if (defaultRemote) {
        items.push({
          kind: "item",
          label: `${t("pushTag")} (${defaultRemote})`,
          icon: <Upload size={13} class="opacity-75" />,
          disabled: !!busyTask(),
          onSelect: async () => {
            try {
              await ipc.pushTag(p, defaultRemote, r.name);
              notify("success", t("pushedTagToast", { name: r.name, remote: defaultRemote }));
            } catch (err) {
              handleError(err);
            }
          },
        });
      }
      items.push(
        { kind: "separator" },
        {
          kind: "item",
          label: t("copyTagName"),
          icon: <Copy size={13} class="opacity-75" />,
          onSelect: () => {
            void navigator.clipboard.writeText(r.name);
            notify("info", `${t("copiedToClipboard")}: ${r.name}`);
          },
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("deleteTag"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => void handleDeleteTag(r.name),
        }
      );
      return items;
    }

    if (r.kind === "remote") {
      const matchedRemote =
        [...remotes()]
          .sort((a, b) => b.name.length - a.name.length)
          .find((rem) => r.name.startsWith(`${rem.name}/`))?.name ?? null;
      const items: ContextMenuEntry[] = [
        {
          kind: "item",
          label: t("checkoutAndTrack"),
          icon: <GitBranch size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: () => void handleCheckout(r),
        },
        ...(matchedRemote
          ? [
              {
                kind: "item" as const,
                label: `${t("fetchRemote")} (${matchedRemote})`,
                icon: <CloudDownload size={13} class="opacity-75" />,
                disabled: !!busyTask(),
                onSelect: () => void fetchActiveRepo(matchedRemote),
              },
            ]
          : []),
        {
          kind: "item",
          label: t("mergeIntoCurrent"),
          icon: <GitMerge size={13} class="opacity-75" />,
          onSelect: () => void handleMerge(r),
        },
        {
          kind: "item",
          label: t("rebaseCurrentOnto"),
          icon: <Layers size={13} class="opacity-75" />,
          onSelect: () => void handleRebaseOntoRef(r.name),
        },
        {
          kind: "item",
          label: t("compareWithHead"),
          icon: <GitCompareArrows size={13} class="opacity-75" />,
          onSelect: () => openCommitCompare(r.name, "HEAD", "three-dot"),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("copyBranchName"),
          icon: <Copy size={13} class="opacity-75" />,
          onSelect: () => {
            void navigator.clipboard.writeText(r.name);
            notify("info", `${t("copiedToClipboard")}: ${r.name}`);
          },
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("deleteRemoteBranch"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => void handleDeleteBranch(r, false),
        },
      ];
      return items;
    }

    // Local branch
    const items: ContextMenuEntry[] = [];
    const upstream = r.upstream?.trim() || null;
    const hasUpstream = Boolean(upstream);
    const configuredRemotes = remotes();
    if (r.isHead) {
      items.push(...buildRepoSyncMenuItems({ isActiveRepo: true, showRemoteActions: hasUpstream }));
      if (configuredRemotes.length > 0) {
        const trackedRemote = upstream
          ? [...configuredRemotes]
              .sort((a, b) => b.name.length - a.name.length)
              .find((rem) => upstream.startsWith(`${rem.name}/`))?.name ?? null
          : null;
        items.push({
          kind: "submenu",
          label: t("pushToRemote"),
          icon: <Upload size={13} class="opacity-80" />,
          disabled: !!busyTask(),
          items: configuredRemotes.map((rem) => {
            const isTracked = rem.name === trackedRemote;
            return {
              kind: "item" as const,
              label: rem.name,
              icon: (
                <Globe
                  size={12}
                  style={{ color: isTracked ? "var(--accent)" : "var(--purple)" }}
                />
              ),
              accent: isTracked,
              badge: isTracked ? t("badgeUpstream") : undefined,
              disabled: !!busyTask(),
              onSelect: () => {
                const remoteUrl = rem.pushUrl || rem.fetchUrl || undefined;
                void runRemoteWithAuth(
                  `${t("push")} ${r.name} → ${rem.name}`,
                  remoteUrl,
                  (jobId, push, auth) =>
                    ipc.pushBranch(
                      jobId,
                      p,
                      rem.name,
                      r.name,
                      false,
                      !hasUpstream,
                      false,
                      push,
                      auth
                    )
                );
              },
            };
          }),
        });
      }
      items.push({ kind: "separator" });
    } else {
      items.push(
        {
          kind: "item",
          label: t("checkoutBranch"),
          icon: <GitBranch size={13} style={{ color: "var(--accent)" }} />,
          accent: true,
          onSelect: () => void handleCheckout(r),
        },
        {
          kind: "item",
          label: t("mergeIntoCurrent"),
          icon: <GitMerge size={13} class="opacity-75" />,
          onSelect: () => void handleMerge(r),
        },
        {
          kind: "item",
          label: t("rebaseCurrentOnto"),
          icon: <Layers size={13} class="opacity-75" />,
          onSelect: () => void handleRebaseOntoRef(r.name),
        },
        {
          kind: "item",
          label: t("interactiveRebase"),
          icon: <Layers size={13} style={{ color: "var(--purple)" }} />,
          onSelect: () => setRebaseModalOnto(r.name),
        },
        { kind: "separator" }
      );
    }

    const defaultRemote = remotes().find((x) => x.name === "origin")?.name ?? remotes()[0]?.name ?? null;
    if (!r.isHead && defaultRemote && hasUpstream) {
      items.push({
        kind: "item",
        label: t("pushBranch"),
        icon: <Upload size={13} class="opacity-75" />,
        disabled: !!busyTask(),
        onSelect: () => {
          const remoteUrl = remotes().find((x) => x.name === defaultRemote)?.pushUrl || remotes().find((x) => x.name === defaultRemote)?.fetchUrl;
          void runRemoteWithAuth(`${t("push")} ${r.name}`, remoteUrl, (jobId, push, auth) =>
            ipc.pushBranch(jobId, p, defaultRemote, r.name, false, !r.upstream, false, push, auth)
          );
        },
      });
    }

    items.push({
      kind: "item",
      label: t("newBranchFromHere"),
      icon: <Plus size={13} class="opacity-75" />,
      onSelect: () => void handleCreateBranchFromRef(r.name),
    });

    const matchedRemote = resolveRemoteRefForLocal(r.name, r.upstream);
    if (matchedRemote) {
      items.push({
        kind: "item",
        label: `${t("compareWithRemote")} (${matchedRemote})`,
        icon: <GitCompareArrows size={13} style={{ color: "var(--accent)" }} />,
        onSelect: () => openCompareWithRemote(r.name, r.upstream),
      });
    }

    if (!r.isHead) {
      items.push({
        kind: "item",
        label: t("compareWithHead"),
        icon: <GitCompareArrows size={13} class="opacity-75" />,
        onSelect: () => openCommitCompare("HEAD", r.name, "two-dot"),
      });
    }

    const otherLocalBranches = localRefs().filter((other) => other.name !== r.name);
    const allRemoteBranches = remoteRefs();
    const compareBranchItems: ContextMenuEntry[] = [];
    for (const other of otherLocalBranches) {
      compareBranchItems.push({
        kind: "item",
        label: other.name,
        icon: (
          <GitBranch
            size={12}
            style={{ color: other.isHead ? "var(--accent)" : undefined }}
            class={other.isHead ? undefined : "opacity-75"}
          />
        ),
        badge: other.isHead ? "HEAD" : undefined,
        onSelect: () => openCommitCompare(other.name, r.name, "two-dot"),
      });
    }
    if (otherLocalBranches.length > 0 && allRemoteBranches.length > 0) {
      compareBranchItems.push({ kind: "separator" });
    }
    for (const rem of allRemoteBranches) {
      compareBranchItems.push({
        kind: "item",
        label: rem.name,
        icon: <Globe size={12} style={{ color: "var(--purple)" }} />,
        onSelect: () => openCommitCompare(rem.name, r.name, "two-dot"),
      });
    }
    items.push({
      kind: "submenu",
      label: t("compareWithBranch"),
      icon: <GitCompareArrows size={13} class="opacity-75" />,
      disabled: compareBranchItems.length === 0,
      searchable: true,
      searchPlaceholder: t("compareSearchBranchPlaceholder"),
      emptyText: t("compareNoMatchingBranches"),
      items: compareBranchItems,
    });

    items.push(
      {
        kind: "item",
        label: t("renameBranch"),
        icon: <Pencil size={13} class="opacity-75" />,
        onSelect: () => void handleRenameBranch(r),
      },
      {
        kind: "item",
        label: t("copyBranchName"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => {
          void navigator.clipboard.writeText(r.name);
          notify("info", `${t("copiedToClipboard")}: ${r.name}`);
        },
      }
    );

    if (!r.isHead) {
      items.push(
        { kind: "separator" },
        {
          kind: "item",
          label: t("deleteBranch"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => void handleDeleteBranch(r, false),
        },
        {
          kind: "item",
          label: t("forceDeleteBranch"),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => void handleDeleteBranch(r, true),
        }
      );
    }

    return items;
  };

  const handleMerge = async (r: RefItem) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const msg = await ipc.mergeBranch(p, r.name, false, false);
      notify("info", msg || t("mergedBranchToast", { name: r.name }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleCreateBranch = async () => {
    const p = activeRepoPath();
    const name = newBranchName()?.trim();
    if (!p || !name) return;
    try {
      await ipc.createBranch(p, name, null, true);
      setNewBranchName(null);
      const q = localSearchQuery().trim().toLowerCase();
      if (q && !name.toLowerCase().includes(q)) {
        setLocalSearchQuery("");
      }
      notify("success", t("createdSwitchedBranch", { name }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleCreateTag = async () => {
    const p = activeRepoPath();
    const name = newTagName()?.trim();
    if (!p || !name) return;
    try {
      await ipc.createTag(p, name, null, null);
      setNewTagName(null);
      const q = tagSearchQuery().trim().toLowerCase();
      if (q && !name.toLowerCase().includes(q)) {
        setTagSearchQuery("");
      }
      notify("success", t("createdTagToast", { name }));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleSaveStash = async () => {
    const p = activeRepoPath();
    if (!p) return;
    const msg = newStashMsg()?.trim() || null;
    try {
      await ipc.saveStash(p, msg, true, false);
      setNewStashMsg(null);
      const q = stashSearchQuery().trim().toLowerCase();
      if (q && (!msg || !msg.toLowerCase().includes(q))) {
        setStashSearchQuery("");
      }
      notify("success", t("stashSaved"));
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const sectionBtnClass =
    "flex w-full items-center justify-between rounded-lg px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer";

  return (
    <aside
      ref={asideRef}
      class="flex flex-1 min-w-0 min-h-0 flex-col p-2 pr-0"
    >
      {/* Block 1: Parent Repositories Card */}
      <div
        ref={reposBlockRef}
        class={`glass-panel flex min-h-0 flex-col overflow-hidden rounded-2xl ${
          !activeRepoPath()
            ? "flex-1"
            : openRepos()
            ? "shrink-0 min-h-[120px]"
            : "shrink-0"
        }`}
        style={
          activeRepoPath() && openRepos()
            ? layout.sidebarReposHeight !== null
              ? {
                  height: `${layout.sidebarReposHeight}px`,
                  "max-height": "calc(100% - 148px)",
                }
              : {
                  "max-height": "45%",
                }
            : undefined
        }
      >
        {/* Quick Repo actions */}
        <div
          class="flex shrink-0 items-center gap-1.5 border-b p-2"
          style={{ "border-color": "var(--divider)" }}
        >
          <button
            class="glass-btn flex-1 !py-1 !px-2 text-[11.5px]"
            onClick={() => void handleOpenRepo()}
            title={t("openLocalRepo")}
          >
            <FolderPlus size={12} />
            <span class="truncate">{t("openRepo")}</span>
          </button>
          <button
            class="glass-btn flex-1 !py-1 !px-2 text-[11.5px]"
            onClick={() => setCloneModalOpen(true)}
            title={t("cloneFromUrl")}
          >
            <Cloud size={12} />
            <span class="truncate">{t("cloneRepo")}</span>
          </button>
          <button
            class="glass-btn !py-1 !px-1.5 text-[11.5px] shrink-0"
            onClick={() => setSidebarCollapsed(true)}
            title={`${t("toggleSidebar")} (⌘\\)`}
          >
            <PanelLeftClose size={12} />
          </button>
        </div>

        {/* Repositories (Grouped, Sortable, Filterable, Live Status) */}
        <div
          ref={reposScrollRef}
          class="flex-1 min-h-0 overflow-y-auto px-1.5 py-2"
        >
          <RepoListSection
            sectionBtnClass={sectionBtnClass}
            scrollContainer={() => reposScrollRef}
            open={openRepos()}
            onOpenChange={setOpenRepos}
          />
        </div>
      </div>

      {/* Block 2: Active Repository Contents Card (Child Scope) */}
      <Show when={activeRepoPath()}>
        <Show
          when={openRepos()}
          fallback={<div class="h-2 shrink-0" />}
        >
          <ResizeHandle
            orientation="horizontal"
            variant="gap"
            title={t("resizeHeightHint")}
            onDragStart={() => {
              reposDragStartHeight =
                layout.sidebarReposHeight ??
                reposBlockRef?.getBoundingClientRect().height ??
                240;
            }}
            onDrag={(dy) => {
              updateLayout(
                "sidebarReposHeight",
                clampReposHeight(reposDragStartHeight + dy)
              );
            }}
            onDragEnd={persistLayout}
            onStep={(step) => {
              const base =
                layout.sidebarReposHeight ??
                reposBlockRef?.getBoundingClientRect().height ??
                240;
              updateLayout("sidebarReposHeight", clampReposHeight(base + step), true);
            }}
            onReset={() => resetLayoutKey("sidebarReposHeight")}
          />
        </Show>

        <section
          class="glass-panel flex flex-1 min-h-[120px] flex-col overflow-hidden rounded-2xl"
        >
          {/* Pinned parent repository context header */}
          <Show when={activeRepoMeta()}>
            {(meta) => (
              <div
                class="flex shrink-0 items-center justify-between gap-1.5 border-b px-2.5 py-1.5"
                style={{
                  background: "var(--glass-pill-bg)",
                  "border-color": "var(--divider)",
                }}
                title={`${t("currentRepoScope")}: ${meta().path}`}
              >
                <div class="flex min-w-0 items-center gap-1.5">
                  <Show
                    when={meta().isWorktree}
                    fallback={
                      <FolderGit2
                        size={12.5}
                        class="shrink-0"
                        style={{ color: "var(--accent)" }}
                      />
                    }
                  >
                    <Layers
                      size={12.5}
                      class="shrink-0"
                      style={{ color: "var(--purple)" }}
                    />
                  </Show>
                  <span class="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                    {meta().name}
                  </span>
                </div>
                <Show when={meta().branch}>
                  <span
                    class="max-w-[46%] shrink-0 truncate rounded-full px-1.5 py-[1px] font-mono text-[10px] font-medium"
                    style={{
                      background: meta().isWorktree
                        ? "var(--purple-soft)"
                        : "var(--accent-soft)",
                      color: meta().isWorktree
                        ? "var(--purple)"
                        : "var(--accent)",
                    }}
                    title={meta().branch!}
                  >
                    {meta().branch}
                  </span>
                </Show>
              </div>
            )}
          </Show>

          <div
            class="flex-1 min-h-0 overflow-y-auto px-1.5 py-2 space-y-2"
            onScroll={() => {
              if (sidebarMenu()) setSidebarMenu(null);
            }}
          >
          {/* Worktrees */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenWt((v) => !v)}>
              <span class="flex items-center gap-1">
                <ChevronRight size={12} class={`chevron-rot ${openWt() ? "open" : ""}`} />
                {t("worktrees")} ({worktrees().length})
              </span>
              <button
                class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                onClick={(e) => {
                  e.stopPropagation();
                  setAddWtModalOpen(true);
                }}
                title={t("addWorktree")}
              >
                <Plus size={12} />
              </button>
            </div>
            <Show when={openWt()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <For each={worktrees()}>
                  {(wt) => {
                    const label = wt.path.split(/[\\/]/).filter(Boolean).pop() || wt.path;
                    const active = () => activeRepoPath() === wt.path;
                    return (
                      <div
                        class="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                        style={{
                          background: active() ? "var(--purple-soft)" : undefined,
                          color: active() ? "var(--purple)" : "var(--text-primary)",
                        }}
                        onClick={() => void openPathAsTab(wt.path, !wt.isMain)}
                        title={wt.path}
                      >
                        <Layers size={12} class="shrink-0" style={{ color: "var(--purple)" }} />
                        <div class="min-w-0 flex-1">
                          <div class="truncate font-medium">{label}</div>
                          <div class="truncate text-[10.5px] opacity-65">
                            {wt.branch || wt.headOid.slice(0, 7)}
                          </div>
                        </div>
                        <Show when={wt.locked}>
                          <Lock size={11} style={{ color: "var(--warning)" }} />
                        </Show>
                        <Show when={wt.conflictCount > 0}>
                          <span class="h-2 w-2 rounded-full" style={{ background: "var(--danger)" }} />
                        </Show>
                        <Show when={wt.conflictCount === 0 && wt.dirtyCount > 0}>
                          <span
                            class="rounded px-1 text-[10px]"
                            style={{ background: "var(--warning-soft)", color: "var(--warning)" }}
                          >
                            {wt.dirtyCount}
                          </span>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>

          {/* Local Branches */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenLocal((v) => !v)}>
              <span class="flex items-center gap-1 min-w-0">
                <ChevronRight size={12} class={`chevron-rot shrink-0 ${openLocal() ? "open" : ""}`} />
                <span class="truncate">
                  {t("localBranches")} (
                  {localSearchQuery().trim().length > 0
                    ? `${filteredLocalRefs().length}/${localRefs().length}`
                    : localRefs().length}
                  )
                </span>
              </span>
              <div class="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  class={`rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${
                    localSearchOpen() || localSearchQuery().trim().length > 0
                      ? "text-[var(--accent)]"
                      : ""
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleRefSearch(
                      localSearchOpen(),
                      setLocalSearchOpen,
                      setLocalSearchQuery,
                      setOpenLocal,
                      () => localSearchInputRef?.focus()
                    );
                  }}
                  title={t("searchLocalBranches")}
                >
                  <Search size={11.5} />
                </button>
                <button
                  type="button"
                  class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenLocal(true);
                    if (localSearchOpen() && !localSearchQuery().trim()) {
                      setLocalSearchOpen(false);
                      setLocalSearchQuery("");
                    }
                    setNewBranchName((prev) => prev ?? "");
                    requestAnimationFrame(() => newBranchInputRef?.focus());
                  }}
                  title={t("createBranch")}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
            <Show when={openLocal()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show when={newBranchName() !== null}>
                  <div class="flex items-center gap-1 px-1 py-1">
                    <input
                      ref={newBranchInputRef}
                      class="glass-input flex-1 !py-1 !px-2 text-[11.5px]"
                      placeholder="feature/..."
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck={false}
                      autocorrect="off"
                      value={newBranchName() ?? ""}
                      onInput={(e) => setNewBranchName(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleCreateBranch();
                        if (e.key === "Escape") setNewBranchName(null);
                      }}
                      autofocus
                    />
                  </div>
                </Show>
                <Show when={localSearchOpen() || localSearchQuery().length > 0}>
                  <RefSectionSearchBar
                    value={localSearchQuery()}
                    placeholder={t("localBranchSearchPlaceholder")}
                    clearTitle={t("clearSearch")}
                    inputRef={(el) => {
                      localSearchInputRef = el;
                    }}
                    onInput={(v) => setLocalSearchQuery(v)}
                    onClear={() => {
                      setLocalSearchQuery("");
                      localSearchInputRef?.focus();
                    }}
                    onClose={() => {
                      setLocalSearchOpen(false);
                      setLocalSearchQuery("");
                    }}
                  />
                </Show>
                <Show when={localSearchQuery().trim().length > 0 && filteredLocalRefs().length === 0}>
                  <div class="rounded-lg px-2 py-2.5 text-center text-[11px] text-[var(--text-muted)]">
                    <div>{t("noMatchingLocalBranches")}</div>
                    <button
                      type="button"
                      class="mt-1 text-[11px] font-medium hover:underline cursor-pointer"
                      style={{ color: "var(--accent)" }}
                      onClick={() => {
                        setLocalSearchQuery("");
                        setLocalSearchOpen(true);
                        requestAnimationFrame(() => localSearchInputRef?.focus());
                      }}
                    >
                      {t("clearSearch")}
                    </button>
                  </div>
                </Show>
                <For each={filteredLocalRefs()}>
                  {(r) => {
                    const isMenuTarget = () =>
                      sidebarMenu()?.kind === "ref" &&
                      (sidebarMenu() as Extract<SidebarMenuState, { kind: "ref" }>).refItem.fullName === r.fullName;
                    return (
                    <div
                      class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                      style={{
                        background: r.isHead
                          ? "var(--accent-soft)"
                          : isMenuTarget()
                          ? "var(--glass-pill-hover)"
                          : undefined,
                        color: r.isHead ? "var(--accent)" : "var(--text-primary)",
                        "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
                      }}
                      onMouseDown={preventContextMenuSelection}
                      onContextMenu={(e) =>
                        openSidebarContextMenu({ kind: "ref", refItem: r, x: e.clientX, y: e.clientY }, e)
                      }
                      onClick={() => {
                        setHistoryScope(r.name);
                        setActiveView("history");
                      }}
                      onDblClick={() => void handleCheckout(r)}
                      title={r.checkedOutIn ? t("checkedOutInTooltip", { path: r.checkedOutIn }) : r.summary}
                    >
                      <GitBranch size={12} class="shrink-0 opacity-75" />
                      <span class="truncate flex-1">
                        <HighlightMatch text={r.name} query={localSearchQuery()} onAccentBg={r.isHead} />
                      </span>
                      <Show when={r.checkedOutIn && !r.isHead}>
                        <span title={r.checkedOutIn!} class="flex items-center">
                          <Layers size={10} style={{ color: "var(--purple)" }} />
                        </span>
                      </Show>
                      <Show when={r.ahead > 0 || r.behind > 0}>
                        <button
                          type="button"
                          class="rounded px-1 text-[10px] opacity-80 font-mono cursor-pointer hover:bg-black/10 dark:hover:bg-white/10 hover:opacity-100"
                          title={t("compareRemoteClickHint")}
                          onClick={(e) => {
                            e.stopPropagation();
                            openCompareWithRemote(r.name, r.upstream);
                          }}
                        >
                          {r.ahead > 0 ? `↑${r.ahead}` : ""}
                          {r.behind > 0 ? `↓${r.behind}` : ""}
                        </button>
                      </Show>
                      <Show when={r.isHead && resolveRemoteRefForLocal(r.name, r.upstream)}>
                        {(remoteName) => (
                          <button
                            type="button"
                            class="hidden group-hover:inline rounded p-0.5 text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                            title={`${t("compareWithRemote")} (${remoteName()})`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openCompareWithRemote(r.name, r.upstream);
                            }}
                          >
                            <GitCompareArrows size={11} />
                          </button>
                        )}
                      </Show>
                      <Show when={!r.isHead}>
                        <div class="hidden group-hover:flex items-center gap-0.5">
                          <button
                            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 text-[var(--accent)]"
                            title={t("compareWithHead")}
                            onClick={(e) => {
                              e.stopPropagation();
                              openCommitCompare("HEAD", r.name);
                            }}
                          >
                            <GitCompareArrows size={11} />
                          </button>
                          <button
                            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                            title={t("mergeBranchTooltip", { name: r.name })}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleMerge(r);
                            }}
                          >
                            <GitMerge size={11} />
                          </button>
                          <button
                            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 text-[var(--purple)]"
                            title={t("interactiveRebase")}
                            onClick={(e) => {
                              e.stopPropagation();
                              setRebaseModalOnto(r.name);
                            }}
                          >
                            <Layers size={11} />
                          </button>
                          <button
                            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 text-[var(--danger)]"
                            title={t("deleteBranch")}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteBranch(r, false);
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </Show>
                    </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>

          {/* Remote Branches */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenRemote((v) => !v)}>
              <span class="flex items-center gap-1 min-w-0">
                <ChevronRight size={12} class={`chevron-rot shrink-0 ${openRemote() ? "open" : ""}`} />
                <span class="truncate">
                  {t("remoteBranches")} (
                  {remoteSearchQuery().trim().length > 0
                    ? `${filteredRemoteRefs().length}/${remoteRefs().length}`
                    : remoteRefs().length}
                  )
                </span>
              </span>
              <div class="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  class={`rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${
                    remoteSearchOpen() || remoteSearchQuery().trim().length > 0
                      ? "text-[var(--accent)]"
                      : ""
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleRefSearch(
                      remoteSearchOpen(),
                      setRemoteSearchOpen,
                      setRemoteSearchQuery,
                      setOpenRemote,
                      () => remoteSearchInputRef?.focus()
                    );
                  }}
                  title={t("searchRemoteBranches")}
                >
                  <Search size={11.5} />
                </button>
              </div>
            </div>
            <Show when={openRemote()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show when={remoteSearchOpen() || remoteSearchQuery().length > 0}>
                  <RefSectionSearchBar
                    value={remoteSearchQuery()}
                    placeholder={t("remoteBranchSearchPlaceholder")}
                    clearTitle={t("clearSearch")}
                    inputRef={(el) => {
                      remoteSearchInputRef = el;
                    }}
                    onInput={(v) => setRemoteSearchQuery(v)}
                    onClear={() => {
                      setRemoteSearchQuery("");
                      remoteSearchInputRef?.focus();
                    }}
                    onClose={() => {
                      setRemoteSearchOpen(false);
                      setRemoteSearchQuery("");
                    }}
                  />
                </Show>
                <Show when={remoteSearchQuery().trim().length > 0 && filteredRemoteRefs().length === 0}>
                  <div class="rounded-lg px-2 py-2.5 text-center text-[11px] text-[var(--text-muted)]">
                    <div>{t("noMatchingRemoteBranches")}</div>
                    <button
                      type="button"
                      class="mt-1 text-[11px] font-medium hover:underline cursor-pointer"
                      style={{ color: "var(--accent)" }}
                      onClick={() => {
                        setRemoteSearchQuery("");
                        setRemoteSearchOpen(true);
                        requestAnimationFrame(() => remoteSearchInputRef?.focus());
                      }}
                    >
                      {t("clearSearch")}
                    </button>
                  </div>
                </Show>
                <For each={filteredRemoteRefs()}>
                  {(r) => {
                    const isMenuTarget = () =>
                      sidebarMenu()?.kind === "ref" &&
                      (sidebarMenu() as Extract<SidebarMenuState, { kind: "ref" }>).refItem.fullName === r.fullName;
                    return (
                    <div
                      class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                      style={{
                        background: isMenuTarget() ? "var(--glass-pill-hover)" : undefined,
                        "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
                      }}
                      onMouseDown={preventContextMenuSelection}
                      onContextMenu={(e) =>
                        openSidebarContextMenu({ kind: "ref", refItem: r, x: e.clientX, y: e.clientY }, e)
                      }
                      onDblClick={() => void handleCheckout(r)}
                      title={t("doubleClickTrackCheckout")}
                    >
                      <Globe size={12} class="shrink-0 opacity-65" />
                      <span class="truncate flex-1">
                        <HighlightMatch text={r.name} query={remoteSearchQuery()} />
                      </span>
                      <button
                        class="hidden group-hover:inline rounded p-0.5 text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10"
                        title={t("compareWithHead")}
                        onClick={(e) => {
                          e.stopPropagation();
                          openCommitCompare(r.name, "HEAD", "three-dot");
                        }}
                      >
                        <GitCompareArrows size={11} />
                      </button>
                    </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>

          {/* Tags */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenTags((v) => !v)}>
              <span class="flex items-center gap-1 min-w-0">
                <ChevronRight size={12} class={`chevron-rot shrink-0 ${openTags() ? "open" : ""}`} />
                <span class="truncate">
                  {t("tags")} (
                  {tagSearchQuery().trim().length > 0
                    ? `${filteredTagRefs().length}/${tagRefs().length}`
                    : tagRefs().length}
                  )
                </span>
              </span>
              <div class="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  class={`rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${
                    tagSearchOpen() || tagSearchQuery().trim().length > 0
                      ? "text-[var(--accent)]"
                      : ""
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleRefSearch(
                      tagSearchOpen(),
                      setTagSearchOpen,
                      setTagSearchQuery,
                      setOpenTags,
                      () => tagSearchInputRef?.focus()
                    );
                  }}
                  title={t("searchTags")}
                >
                  <Search size={11.5} />
                </button>
                <button
                  type="button"
                  class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenTags(true);
                    if (tagSearchOpen() && !tagSearchQuery().trim()) {
                      setTagSearchOpen(false);
                      setTagSearchQuery("");
                    }
                    setNewTagName((prev) => prev ?? "");
                    requestAnimationFrame(() => newTagInputRef?.focus());
                  }}
                  title={t("createTag")}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
            <Show when={openTags()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show when={newTagName() !== null}>
                  <div class="px-1 py-1">
                    <input
                      ref={newTagInputRef}
                      class="glass-input w-full !py-1 !px-2 text-[11.5px]"
                      placeholder="v1.0.0"
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck={false}
                      autocorrect="off"
                      value={newTagName() ?? ""}
                      onInput={(e) => setNewTagName(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleCreateTag();
                        if (e.key === "Escape") setNewTagName(null);
                      }}
                      autofocus
                    />
                  </div>
                </Show>
                <Show when={tagSearchOpen() || tagSearchQuery().length > 0}>
                  <RefSectionSearchBar
                    value={tagSearchQuery()}
                    placeholder={t("tagSearchPlaceholder")}
                    clearTitle={t("clearSearch")}
                    inputRef={(el) => {
                      tagSearchInputRef = el;
                    }}
                    onInput={(v) => setTagSearchQuery(v)}
                    onClear={() => {
                      setTagSearchQuery("");
                      tagSearchInputRef?.focus();
                    }}
                    onClose={() => {
                      setTagSearchOpen(false);
                      setTagSearchQuery("");
                    }}
                  />
                </Show>
                <Show when={tagSearchQuery().trim().length > 0 && filteredTagRefs().length === 0}>
                  <div class="rounded-lg px-2 py-2.5 text-center text-[11px] text-[var(--text-muted)]">
                    <div>{t("noMatchingTags")}</div>
                    <button
                      type="button"
                      class="mt-1 text-[11px] font-medium hover:underline cursor-pointer"
                      style={{ color: "var(--accent)" }}
                      onClick={() => {
                        setTagSearchQuery("");
                        setTagSearchOpen(true);
                        requestAnimationFrame(() => tagSearchInputRef?.focus());
                      }}
                    >
                      {t("clearSearch")}
                    </button>
                  </div>
                </Show>
                <For each={filteredTagRefs()}>
                  {(r) => {
                    const isMenuTarget = () =>
                      sidebarMenu()?.kind === "ref" &&
                      (sidebarMenu() as Extract<SidebarMenuState, { kind: "ref" }>).refItem.fullName === r.fullName;
                    return (
                    <div
                      class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                      style={{
                        background: isMenuTarget() ? "var(--glass-pill-hover)" : undefined,
                        "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
                      }}
                      onMouseDown={preventContextMenuSelection}
                      onContextMenu={(e) =>
                        openSidebarContextMenu({ kind: "ref", refItem: r, x: e.clientX, y: e.clientY }, e)
                      }
                    >
                      <Tag size={12} class="shrink-0 opacity-70" style={{ color: "var(--warning)" }} />
                      <span class="truncate flex-1">
                        <HighlightMatch text={r.name} query={tagSearchQuery()} />
                      </span>
                      <button
                        class="hidden group-hover:inline rounded p-0.5 text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                        title={t("compareWithHead")}
                        onClick={(e) => {
                          e.stopPropagation();
                          openCommitCompare("HEAD", r.name);
                        }}
                      >
                        <GitCompareArrows size={11} />
                      </button>
                      <button
                        class="hidden group-hover:inline rounded p-0.5 text-[var(--danger)] hover:bg-black/10 cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteTag(r.name);
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>

          {/* Stashes */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenStashes((v) => !v)}>
              <span class="flex items-center gap-1 min-w-0">
                <ChevronRight size={12} class={`chevron-rot shrink-0 ${openStashes() ? "open" : ""}`} />
                <span class="truncate">
                  {t("stashes")} (
                  {stashSearchQuery().trim().length > 0
                    ? `${filteredStashes().length}/${stashes().length}`
                    : stashes().length}
                  )
                </span>
              </span>
              <div class="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  class={`rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${
                    stashSearchOpen() || stashSearchQuery().trim().length > 0
                      ? "text-[var(--accent)]"
                      : ""
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleRefSearch(
                      stashSearchOpen(),
                      setStashSearchOpen,
                      setStashSearchQuery,
                      setOpenStashes,
                      () => stashSearchInputRef?.focus()
                    );
                  }}
                  title={t("searchStashes")}
                >
                  <Search size={11.5} />
                </button>
                <button
                  type="button"
                  class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenStashes(true);
                    if (stashSearchOpen() && !stashSearchQuery().trim()) {
                      setStashSearchOpen(false);
                      setStashSearchQuery("");
                    }
                    setNewStashMsg((prev) => prev ?? "");
                    requestAnimationFrame(() => newStashInputRef?.focus());
                  }}
                  title={t("saveStash")}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
            <Show when={openStashes()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show when={newStashMsg() !== null}>
                  <div class="px-1 py-1">
                    <input
                      ref={newStashInputRef}
                      class="glass-input w-full !py-1 !px-2 text-[11.5px]"
                      placeholder={t("stashMessageInlinePlaceholder")}
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck={false}
                      autocorrect="off"
                      value={newStashMsg() ?? ""}
                      onInput={(e) => setNewStashMsg(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleSaveStash();
                        if (e.key === "Escape") setNewStashMsg(null);
                      }}
                      autofocus
                    />
                  </div>
                </Show>
                <Show when={stashSearchOpen() || stashSearchQuery().length > 0}>
                  <RefSectionSearchBar
                    value={stashSearchQuery()}
                    placeholder={t("stashSearchPlaceholder")}
                    clearTitle={t("clearSearch")}
                    inputRef={(el) => {
                      stashSearchInputRef = el;
                    }}
                    onInput={(v) => setStashSearchQuery(v)}
                    onClear={() => {
                      setStashSearchQuery("");
                      stashSearchInputRef?.focus();
                    }}
                    onClose={() => {
                      setStashSearchOpen(false);
                      setStashSearchQuery("");
                    }}
                  />
                </Show>
                <Show when={stashSearchQuery().trim().length > 0 && filteredStashes().length === 0}>
                  <div class="rounded-lg px-2 py-2.5 text-center text-[11px] text-[var(--text-muted)]">
                    <div>{t("noMatchingStashes")}</div>
                    <button
                      type="button"
                      class="mt-1 text-[11px] font-medium hover:underline cursor-pointer"
                      style={{ color: "var(--accent)" }}
                      onClick={() => {
                        setStashSearchQuery("");
                        setStashSearchOpen(true);
                        requestAnimationFrame(() => stashSearchInputRef?.focus());
                      }}
                    >
                      {t("clearSearch")}
                    </button>
                  </div>
                </Show>
                <For each={filteredStashes()}>
                  {(st) => {
                    const isMenuTarget = () =>
                      sidebarMenu()?.kind === "stash" &&
                      (sidebarMenu() as Extract<SidebarMenuState, { kind: "stash" }>).stash.refName === st.refName;
                    return (
                    <div
                      class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                      style={{
                        background: isMenuTarget() ? "var(--glass-pill-hover)" : undefined,
                        "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
                      }}
                      onClick={() => setStashPreviewTarget(st)}
                      onMouseDown={preventContextMenuSelection}
                      onContextMenu={(e) =>
                        openSidebarContextMenu({ kind: "stash", stash: st, x: e.clientX, y: e.clientY }, e)
                      }
                    >
                      <Archive size={12} class="shrink-0 opacity-70" />
                      <span class="truncate flex-1" title={st.message}>
                        <HighlightMatch text={`${st.refName}: ${st.message}`} query={stashSearchQuery()} />
                      </span>
                      <button
                        class="hidden group-hover:inline text-[10px] px-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const p = activeRepoPath();
                          if (!p) return;
                          await ipc.applyStash(p, st.refName, true).catch(handleError);
                          await refreshAllActiveRepo();
                        }}
                      >
                        {t("stashPopShort")}
                      </button>
                      <button
                        class="hidden group-hover:inline rounded p-0.5 text-[var(--danger)] cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDropStash(st);
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>

          {/* Submodules */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenSubmodules((v) => !v)}>
              <span class="flex items-center gap-1">
                <ChevronRight size={12} class={`chevron-rot ${openSubmodules() ? "open" : ""}`} />
                {t("submodules")} ({submodules().length})
              </span>
              <div class="flex items-center gap-0.5">
                <Show when={submodules().length > 0}>
                  <button
                    class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                    disabled={!!busyTask()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleSyncSubmodules();
                    }}
                    title={t("submoduleSyncAll")}
                  >
                    <Link2 size={11.5} />
                  </button>
                  <button
                    class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                    disabled={!!busyTask()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleUpdateSubmodules(undefined, false);
                    }}
                    title={t("submoduleUpdateAll")}
                  >
                    <RefreshCw size={11.5} />
                  </button>
                </Show>
                <button
                  class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenSubmodules(true);
                    setAddSubmoduleModalOpen(true);
                  }}
                  title={t("addSubmodule")}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
            <Show when={openSubmodules()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show
                  when={submodules().length > 0}
                  fallback={
                    <button
                      class="w-full rounded-lg px-2 py-1.5 text-left text-[11px] text-[var(--text-muted)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                      onClick={() => setAddSubmoduleModalOpen(true)}
                    >
                      + {t("addSubmodule")}
                    </button>
                  }
                >
                  <For each={submodules()}>
                    {(sub) => {
                      const isMenuTarget = () =>
                        sidebarMenu()?.kind === "submodule" &&
                        (sidebarMenu() as Extract<SidebarMenuState, { kind: "submodule" }>).sub.path ===
                          sub.path;
                      const stateMeta = () => {
                        switch (sub.state) {
                          case "uninitialized":
                            return {
                              label: t("submoduleStateUninitialized"),
                              bg: "var(--warning-soft, rgba(245, 158, 11, 0.16))",
                              color: "var(--warning)",
                            };
                          case "modified":
                            return {
                              label: t("submoduleStateModified"),
                              bg: "var(--warning-soft, rgba(245, 158, 11, 0.16))",
                              color: "var(--warning)",
                            };
                          case "conflict":
                            return {
                              label: t("submoduleStateConflict"),
                              bg: "var(--danger-soft)",
                              color: "var(--danger)",
                            };
                          default:
                            return {
                              label: sub.shortOid,
                              bg: "var(--glass-pill-bg)",
                              color: "var(--text-muted)",
                            };
                        }
                      };
                      return (
                        <div
                          class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                          style={{
                            background: isMenuTarget() ? "var(--glass-pill-hover)" : undefined,
                            "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
                          }}
                          title={`${sub.path}\n${sub.shortOid}${sub.describe ? ` (${sub.describe})` : ""}${
                            sub.url ? `\n${sub.url}` : ""
                          }`}
                          onDblClick={() => {
                            if (sub.initialized) {
                              void openPathAsTab(sub.fullPath);
                            } else {
                              handleUpdateSubmodules(sub, false);
                            }
                          }}
                          onMouseDown={preventContextMenuSelection}
                          onContextMenu={(e) =>
                            openSidebarContextMenu(
                              { kind: "submodule", sub, x: e.clientX, y: e.clientY },
                              e
                            )
                          }
                        >
                          <Boxes
                            size={12}
                            class="shrink-0"
                            style={{
                              color:
                                sub.state === "conflict"
                                  ? "var(--danger)"
                                  : sub.state === "modified" || sub.state === "uninitialized"
                                  ? "var(--warning)"
                                  : "var(--accent)",
                              opacity: sub.initialized ? 0.9 : 0.55,
                            }}
                          />
                          <span class="truncate flex-1">{sub.path}</span>
                          <span
                            class="shrink-0 rounded px-1 py-0.2 text-[9.5px] font-mono group-hover:hidden"
                            style={{
                              background: stateMeta().bg,
                              color: stateMeta().color,
                            }}
                          >
                            {stateMeta().label}
                          </span>
                          <div class="hidden group-hover:flex shrink-0 items-center gap-0.5">
                            <Show when={sub.initialized}>
                              <button
                                class="rounded p-0.5 text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                                title={t("submoduleOpenInTab")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void openPathAsTab(sub.fullPath);
                                }}
                              >
                                <ExternalLink size={11} />
                              </button>
                            </Show>
                            <button
                              class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                              title={t("submoduleUpdate")}
                              disabled={!!busyTask()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleUpdateSubmodules(sub, false);
                              }}
                            >
                              <Download size={11} />
                            </button>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                </Show>
              </div>
            </Show>
          </div>

          {/* Remotes */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenRemotes((v) => !v)}>
              <span class="flex items-center gap-1">
                <ChevronRight size={12} class={`chevron-rot ${openRemotes() ? "open" : ""}`} />
                {t("remotes")} ({remotes().length})
              </span>
              <div class="flex items-center gap-0.5">
                <button
                  class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRemotesModal({ mode: "manage" });
                  }}
                  title={t("manageRemotes")}
                >
                  <Settings2 size={11.5} />
                </button>
                <button
                  class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenRemotes(true);
                    setRemotesModal({ mode: "add" });
                  }}
                  title={t("addRemote")}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
            <Show when={openRemotes()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show
                  when={remotes().length > 0}
                  fallback={
                    <button
                      class="w-full rounded-lg px-2 py-1.5 text-left text-[11px] text-[var(--text-muted)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                      onClick={() => setRemotesModal({ mode: "add" })}
                    >
                      + {t("addRemote")}
                    </button>
                  }
                >
                  <For each={remotes()}>
                    {(rem) => {
                      const isMenuTarget = () =>
                        sidebarMenu()?.kind === "remote" &&
                        (sidebarMenu() as Extract<SidebarMenuState, { kind: "remote" }>).remote.name === rem.name;
                      return (
                      <div
                        class="group flex items-start gap-1.5 rounded-lg px-2 py-1 text-[11.5px] cursor-pointer select-none hover:bg-black/5 dark:hover:bg-white/5"
                        style={{
                          background: isMenuTarget() ? "var(--glass-pill-hover)" : undefined,
                          "box-shadow": isMenuTarget() ? "inset 0 0 0 1px var(--accent)" : undefined,
                        }}
                        onMouseDown={preventContextMenuSelection}
                        onContextMenu={(e) =>
                          openSidebarContextMenu({ kind: "remote", remote: rem, x: e.clientX, y: e.clientY }, e)
                        }
                        onClick={() => setRemotesModal({ mode: "manage" })}
                        title={`${rem.name}\n${t("remoteFetchShort")}: ${rem.fetchUrl}${
                          rem.pushUrl && rem.pushUrl !== rem.fetchUrl
                            ? `\n${t("remotePushShort")}: ${rem.pushUrl}`
                            : ""
                        }`}
                      >
                        <Globe size={12} class="mt-0.5 shrink-0 opacity-65" />
                        <div class="min-w-0 flex-1">
                          <div class="truncate font-medium">{rem.name}</div>
                          <div class="truncate text-[10.5px] opacity-60 font-mono">
                            {rem.fetchUrl}
                          </div>
                        </div>
                        <div class="hidden group-hover:flex shrink-0 items-center gap-0.5 pt-0.5">
                          <button
                            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                            title={t("fetchRemote")}
                            disabled={!!busyTask()}
                            onClick={(e) => {
                              e.stopPropagation();
                              void fetchActiveRepo(rem.name);
                            }}
                          >
                            <RefreshCw size={11} />
                          </button>
                          <button
                            class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                            title={t("editRemote")}
                            onClick={(e) => {
                              e.stopPropagation();
                              setRemotesModal({ mode: "edit", remoteName: rem.name });
                            }}
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            class="rounded p-0.5 text-[var(--danger)] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                            title={t("deleteRemote")}
                            onClick={(e) => {
                              e.stopPropagation();
                              setRemotesModal({ mode: "delete", remoteName: rem.name });
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                      );
                    }}
                  </For>
                </Show>
              </div>
            </Show>
          </div>
          </div>
        </section>
      </Show>

      <ContextMenu
        open={sidebarMenu() !== null}
        x={sidebarMenu()?.x ?? 0}
        y={sidebarMenu()?.y ?? 0}
        header={sidebarMenuHeader()}
        items={buildSidebarMenuItems()}
        onClose={() => setSidebarMenu(null)}
      />
    </aside>
  );
}

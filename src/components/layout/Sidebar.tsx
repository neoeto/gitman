import { createMemo, createSignal, For, Show } from "solid-js";
import {
  Archive,
  ChevronRight,
  Cloud,
  FolderGit2,
  FolderPlus,
  GitBranch,
  GitCompareArrows,
  GitMerge,
  Globe,
  Layers,
  Lock,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Star,
  Tag,
  Trash2,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import type { RefItem } from "@/lib/types";
import {
  activeRepoPath,
  busyTask,
  handleError,
  notify,
  openCommitCompare,
  openPathAsTab,
  prefs,
  refreshAllActiveRepo,
  refs,
  remotes,
  repos,
  runWithProgress,
  setActiveView,
  setAddWtModalOpen,
  setCloneModalOpen,
  setHistoryScope,
  setRebaseModalOnto,
  setRemotesModal,
  setSidebarCollapsed,
  stashes,
  t,
  worktrees,
} from "@/stores/appStore";

export function Sidebar() {
  const [openRepos, setOpenRepos] = createSignal(true);
  const [openWt, setOpenWt] = createSignal(true);
  const [openLocal, setOpenLocal] = createSignal(true);
  const [openRemote, setOpenRemote] = createSignal(false);
  const [openTags, setOpenTags] = createSignal(false);
  const [openStashes, setOpenStashes] = createSignal(false);
  const [openRemotes, setOpenRemotes] = createSignal(false);
  const [newBranchName, setNewBranchName] = createSignal<string | null>(null);
  const [newTagName, setNewTagName] = createSignal<string | null>(null);
  const [newStashMsg, setNewStashMsg] = createSignal<string | null>(null);

  const localRefs = createMemo(() => refs().filter((r) => r.kind === "local"));
  const remoteRefs = createMemo(() => refs().filter((r) => r.kind === "remote"));
  const tagRefs = createMemo(() => refs().filter((r) => r.kind === "tag"));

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
      notify("success", `Switched to ${r.name}`);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleDeleteBranch = async (r: RefItem, force = false) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      await ipc.deleteBranch(p, r.name, force, r.kind === "remote");
      notify("success", `Deleted ${r.name}`);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleMerge = async (r: RefItem) => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      const msg = await ipc.mergeBranch(p, r.name, false, false);
      notify("info", msg || `Merged ${r.name}`);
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
      notify("success", `Created & switched to ${name}`);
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
      notify("success", `Tag ${name} created`);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const handleSaveStash = async () => {
    const p = activeRepoPath();
    if (!p) return;
    try {
      await ipc.saveStash(p, newStashMsg()?.trim() || null, true, false);
      setNewStashMsg(null);
      notify("success", "Stash saved");
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    }
  };

  const sectionBtnClass =
    "flex w-full items-center justify-between rounded-lg px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer";

  return (
    <aside class="glass-panel flex flex-1 min-w-0 flex-col overflow-hidden rounded-2xl m-2 mr-0">
      {/* Quick Repo actions */}
      <div class="flex items-center gap-1.5 border-b p-2" style={{ "border-color": "var(--divider)" }}>
        <button class="glass-btn flex-1 !py-1 text-[11.5px]" onClick={() => void handleOpenRepo()}>
          <FolderPlus size={12} />
          <span>{t("openRepo")}</span>
        </button>
        <button class="glass-btn !py-1 !px-2 text-[11.5px]" onClick={() => setCloneModalOpen(true)} title={t("cloneRepo")}>
          <Cloud size={12} />
        </button>
        <button
          class="glass-btn !py-1 !px-1.5 text-[11.5px]"
          onClick={() => setSidebarCollapsed(true)}
          title={`${t("toggleSidebar")} (⌘\\)`}
        >
          <PanelLeftClose size={12} />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-1.5 py-2 space-y-2">
        {/* Repositories */}
        <div>
          <button class={sectionBtnClass} onClick={() => setOpenRepos((v) => !v)}>
            <span class="flex items-center gap-1">
              <ChevronRight size={12} class={`chevron-rot ${openRepos() ? "open" : ""}`} />
              {t("repos")} ({repos().length})
            </span>
          </button>
          <Show when={openRepos()}>
            <div class="accordion-enter mt-0.5 space-y-0.5">
              <For each={repos()}>
                {(repo) => {
                  const isActive = () => activeRepoPath() === repo.path;
                  return (
                    <div
                      class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] cursor-pointer transition-colors"
                      style={{
                        background: isActive() ? "var(--accent-soft)" : undefined,
                        color: isActive() ? "var(--accent)" : "var(--text-primary)",
                      }}
                      onClick={() => void openPathAsTab(repo.path)}
                      title={repo.path}
                    >
                      <FolderGit2 size={13} class="shrink-0 opacity-80" />
                      <span class="truncate flex-1">{repo.name}</span>
                      <Show when={repo.favorite}>
                        <Star size={11} style={{ color: "var(--warning)" }} />
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>

        <Show when={activeRepoPath()}>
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
              <span class="flex items-center gap-1">
                <ChevronRight size={12} class={`chevron-rot ${openLocal() ? "open" : ""}`} />
                {t("localBranches")} ({localRefs().length})
              </span>
              <button
                class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenLocal(true);
                  setNewBranchName("");
                }}
                title={t("createBranch")}
              >
                <Plus size={12} />
              </button>
            </div>
            <Show when={openLocal()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show when={newBranchName() !== null}>
                  <div class="flex items-center gap-1 px-1 py-1">
                    <input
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
                <For each={localRefs()}>
                  {(r) => (
                    <div
                      class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                      style={{
                        background: r.isHead ? "var(--accent-soft)" : undefined,
                        color: r.isHead ? "var(--accent)" : "var(--text-primary)",
                      }}
                      onClick={() => {
                        setHistoryScope(r.name);
                        setActiveView("history");
                      }}
                      onDblClick={() => void handleCheckout(r)}
                      title={r.checkedOutIn ? `Checked out in: ${r.checkedOutIn}` : r.summary}
                    >
                      <GitBranch size={12} class="shrink-0 opacity-75" />
                      <span class="truncate flex-1">{r.name}</span>
                      <Show when={r.checkedOutIn && !r.isHead}>
                        <span title={r.checkedOutIn!} class="flex items-center">
                          <Layers size={10} style={{ color: "var(--purple)" }} />
                        </span>
                      </Show>
                      <Show when={r.ahead > 0 || r.behind > 0}>
                        <span class="text-[10px] opacity-70 font-mono">
                          {r.ahead > 0 ? `↑${r.ahead}` : ""}
                          {r.behind > 0 ? `↓${r.behind}` : ""}
                        </span>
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
                            title={`Merge ${r.name}`}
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
                            title="Delete branch"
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
                  )}
                </For>
              </div>
            </Show>
          </div>

          {/* Remote Branches */}
          <div>
            <button class={sectionBtnClass} onClick={() => setOpenRemote((v) => !v)}>
              <span class="flex items-center gap-1">
                <ChevronRight size={12} class={`chevron-rot ${openRemote() ? "open" : ""}`} />
                {t("remoteBranches")} ({remoteRefs().length})
              </span>
            </button>
            <Show when={openRemote()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <For each={remoteRefs()}>
                  {(r) => (
                    <div
                      class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                      onDblClick={() => void handleCheckout(r)}
                      title="Double-click to track & checkout"
                    >
                      <Globe size={12} class="shrink-0 opacity-65" />
                      <span class="truncate flex-1">{r.name}</span>
                      <button
                        class="hidden group-hover:inline rounded p-0.5 text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10"
                        title={t("compareWithHead")}
                        onClick={(e) => {
                          e.stopPropagation();
                          openCommitCompare("HEAD", r.name);
                        }}
                      >
                        <GitCompareArrows size={11} />
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>

          {/* Tags */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenTags((v) => !v)}>
              <span class="flex items-center gap-1">
                <ChevronRight size={12} class={`chevron-rot ${openTags() ? "open" : ""}`} />
                {t("tags")} ({tagRefs().length})
              </span>
              <button
                class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenTags(true);
                  setNewTagName("");
                }}
                title={t("createTag")}
              >
                <Plus size={12} />
              </button>
            </div>
            <Show when={openTags()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show when={newTagName() !== null}>
                  <div class="px-1 py-1">
                    <input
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
                <For each={tagRefs()}>
                  {(r) => (
                    <div class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] hover:bg-black/5 dark:hover:bg-white/5">
                      <Tag size={12} class="shrink-0 opacity-70" style={{ color: "var(--warning)" }} />
                      <span class="truncate flex-1">{r.name}</span>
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
                        class="hidden group-hover:inline rounded p-0.5 text-[var(--danger)] hover:bg-black/10"
                        onClick={async () => {
                          const p = activeRepoPath();
                          if (!p) return;
                          await ipc.deleteTag(p, r.name).catch(handleError);
                          await refreshAllActiveRepo();
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>

          {/* Stashes */}
          <div>
            <div class={sectionBtnClass} onClick={() => setOpenStashes((v) => !v)}>
              <span class="flex items-center gap-1">
                <ChevronRight size={12} class={`chevron-rot ${openStashes() ? "open" : ""}`} />
                {t("stashes")} ({stashes().length})
              </span>
              <button
                class="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenStashes(true);
                  setNewStashMsg("");
                }}
                title={t("saveStash")}
              >
                <Plus size={12} />
              </button>
            </div>
            <Show when={openStashes()}>
              <div class="accordion-enter mt-0.5 space-y-0.5">
                <Show when={newStashMsg() !== null}>
                  <div class="px-1 py-1">
                    <input
                      class="glass-input w-full !py-1 !px-2 text-[11.5px]"
                      placeholder="Stash message (Enter)"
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
                <For each={stashes()}>
                  {(st) => (
                    <div class="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] hover:bg-black/5 dark:hover:bg-white/5">
                      <Archive size={12} class="shrink-0 opacity-70" />
                      <span class="truncate flex-1" title={st.message}>
                        {st.refName}: {st.message}
                      </span>
                      <button
                        class="hidden group-hover:inline text-[10px] px-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
                        onClick={async () => {
                          const p = activeRepoPath();
                          if (!p) return;
                          await ipc.applyStash(p, st.refName, true).catch(handleError);
                          await refreshAllActiveRepo();
                        }}
                      >
                        Pop
                      </button>
                      <button
                        class="hidden group-hover:inline rounded p-0.5 text-[var(--danger)] cursor-pointer"
                        onClick={async () => {
                          const p = activeRepoPath();
                          if (!p) return;
                          await ipc.dropStash(p, st.refName).catch(handleError);
                          await refreshAllActiveRepo();
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  )}
                </For>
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
                    {(rem) => (
                      <div
                        class="group flex items-start gap-1.5 rounded-lg px-2 py-1 text-[11.5px] cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                        onClick={() => setRemotesModal({ mode: "manage" })}
                        title={`${rem.name}\nFetch: ${rem.fetchUrl}${
                          rem.pushUrl && rem.pushUrl !== rem.fetchUrl
                            ? `\nPush: ${rem.pushUrl}`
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
                              const p = activeRepoPath();
                              if (!p) return;
                              void runWithProgress(`${t("fetch")} ${rem.name}`, (jobId, push) =>
                                ipc.fetchRemote(jobId, p, rem.name, prefs().fetchPrune, push)
                              );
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
                    )}
                  </For>
                </Show>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    </aside>
  );
}

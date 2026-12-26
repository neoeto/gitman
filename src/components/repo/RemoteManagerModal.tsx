import { createEffect, createSignal, For, on, Show, untrack } from "solid-js";
import {
  Check,
  Copy,
  Globe,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-solid";
import { ipc } from "@/lib/ipc";
import type { RemoteInfo } from "@/lib/types";
import {
  activeRepoPath,
  busyTask,
  handleError,
  notify,
  prefs,
  refreshAllActiveRepo,
  refreshRefsAndStashes,
  remotes,
  remotesModal,
  runRemoteWithAuth,
  setRemotesModal,
  t,
} from "@/stores/appStore";

export function RemoteManagerModal() {
  let addNameInputRef: HTMLInputElement | undefined;
  let addUrlInputRef: HTMLInputElement | undefined;
  let editNameInputRef: HTMLInputElement | undefined;

  const [adding, setAdding] = createSignal(false);
  const [newName, setNewName] = createSignal("");
  const [newUrl, setNewUrl] = createSignal("");
  const [newPushUrl, setNewPushUrl] = createSignal("");
  const [fetchAfterAdd, setFetchAfterAdd] = createSignal(false);

  const [editingName, setEditingName] = createSignal<string | null>(null);
  const [editName, setEditName] = createSignal("");
  const [editUrl, setEditUrl] = createSignal("");
  const [editPushUrl, setEditPushUrl] = createSignal("");

  const [confirmDelete, setConfirmDelete] = createSignal<string | null>(null);
  const [submitting, setSubmitting] = createSignal(false);

  const startEdit = (rem: RemoteInfo) => {
    setAdding(false);
    setConfirmDelete(null);
    setEditingName(rem.name);
    setEditName(rem.name);
    setEditUrl(rem.fetchUrl);
    setEditPushUrl(rem.pushUrl && rem.pushUrl !== rem.fetchUrl ? rem.pushUrl : "");
  };

  const resetForms = () => {
    setAdding(false);
    setNewName("");
    setNewUrl("");
    setNewPushUrl("");
    setFetchAfterAdd(false);
    setEditingName(null);
    setConfirmDelete(null);
  };

  createEffect(
    on(remotesModal, (state) => {
      if (!state) {
        resetForms();
        return;
      }
      const p = untrack(activeRepoPath);
      if (p) {
        void refreshRefsAndStashes(p);
      }
      const currentRemotes = untrack(remotes);
      if (state.mode === "add") {
        setEditingName(null);
        setConfirmDelete(null);
        setAdding(true);
        const hasOrigin = currentRemotes.some((r) => r.name === "origin");
        setNewName(hasOrigin ? "" : "origin");
        setNewUrl("");
        setNewPushUrl("");
      } else if (state.mode === "edit") {
        const target = currentRemotes.find((r) => r.name === state.remoteName);
        if (target) {
          startEdit(target);
        } else {
          resetForms();
        }
      } else if (state.mode === "delete") {
        resetForms();
        setConfirmDelete(state.remoteName);
      } else {
        resetForms();
      }
    })
  );

  createEffect(() => {
    if (!remotesModal() || !adding()) return;
    const prefilledName = untrack(newName).trim();
    requestAnimationFrame(() => {
      if (prefilledName) {
        addUrlInputRef?.focus();
      } else {
        addNameInputRef?.focus();
      }
    });
  });

  createEffect(() => {
    if (!remotesModal() || !editingName()) return;
    requestAnimationFrame(() => {
      editNameInputRef?.focus();
      editNameInputRef?.select();
    });
  });

  const handleClose = () => {
    if (submitting()) return;
    setRemotesModal(null);
  };

  const handleAdd = async () => {
    const p = activeRepoPath();
    const name = newName().trim();
    const url = newUrl().trim();
    const pushUrl = newPushUrl().trim() || null;
    if (!p || !name || !url) return;

    setSubmitting(true);
    try {
      await ipc.addRemote(p, name, url, pushUrl);
      notify("success", `${t("remoteAdded")}: ${name}`);
      const shouldFetch = fetchAfterAdd();
      setAdding(false);
      setNewName("");
      setNewUrl("");
      setNewPushUrl("");
      setFetchAfterAdd(false);
      await refreshRefsAndStashes(p);
      if (shouldFetch) {
        await runRemoteWithAuth(`${t("fetch")} ${name}`, url, (jobId, push, auth) =>
          ipc.fetchRemote(jobId, p, name, prefs().fetchPrune, push, auth)
        );
      }
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (original: RemoteInfo) => {
    const p = activeRepoPath();
    const targetName = editName().trim();
    const targetUrl = editUrl().trim();
    const targetPushUrl = editPushUrl().trim() || null;
    if (!p || !targetName || !targetUrl) return;

    setSubmitting(true);
    try {
      let currentName = original.name;
      if (targetName !== original.name) {
        await ipc.renameRemote(p, original.name, targetName);
        currentName = targetName;
      }
      const origPush =
        original.pushUrl && original.pushUrl !== original.fetchUrl
          ? original.pushUrl
          : null;
      if (targetUrl !== original.fetchUrl || targetPushUrl !== origPush) {
        await ipc.setRemoteUrl(p, currentName, targetUrl, targetPushUrl);
      }
      setEditingName(null);
      notify("success", `${t("remoteUpdated")}: ${currentName}`);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (name: string) => {
    const p = activeRepoPath();
    if (!p) return;

    setSubmitting(true);
    try {
      await ipc.removeRemote(p, name);
      setConfirmDelete(null);
      if (editingName() === name) setEditingName(null);
      notify("success", `${t("remoteRemoved")}: ${name}`);
      await refreshAllActiveRepo();
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleFetchOne = async (rem: RemoteInfo) => {
    const p = activeRepoPath();
    if (!p) return;
    await runRemoteWithAuth(
      `${t("fetch")} ${rem.name}`,
      rem.fetchUrl || rem.pushUrl || undefined,
      (jobId, push, auth) =>
        ipc.fetchRemote(jobId, p, rem.name, prefs().fetchPrune, push, auth)
    );
  };

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      notify("info", t("remoteCopiedUrl"));
    } catch (err) {
      handleError(err);
    }
  };

  const hasOrigin = () => remotes().some((r) => r.name === "origin");

  return (
    <Show when={remotesModal() !== null}>
      <div
        class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
        onClick={handleClose}
      >
        <div
          class="modal-card glass-float glass-refract-rim flex max-h-[82vh] w-full max-w-xl flex-col rounded-2xl p-4"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div
            class="flex items-center justify-between gap-2 pb-3 border-b"
            style={{ "border-color": "var(--divider)" }}
          >
            <div class="flex items-center gap-2">
              <Globe size={15} style={{ color: "var(--accent)" }} />
              <h3 class="text-[14.5px] font-semibold">{t("manageRemotes")}</h3>
              <span
                class="rounded-full px-1.5 py-0.5 text-[10.5px] font-medium"
                style={{
                  background: "var(--glass-bg-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                {remotes().length}
              </span>
            </div>
            <div class="flex items-center gap-1.5">
              <button
                class="glass-btn glass-btn-primary !py-1 !px-2.5 text-[12px]"
                disabled={submitting()}
                onClick={() => {
                  setEditingName(null);
                  setConfirmDelete(null);
                  const next = !adding();
                  setAdding(next);
                  if (next && !newName()) {
                    setNewName(hasOrigin() ? "" : "origin");
                  }
                }}
              >
                <Plus size={12} />
                <span>{t("addRemote")}</span>
              </button>
              <button class="glass-btn !p-1" onClick={handleClose}>
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Body */}
          <div class="mt-3 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
            {/* Add Remote Form */}
            <Show when={adding()}>
              <div
                class="rounded-xl border p-3 space-y-2.5"
                style={{
                  background: "var(--glass-bg-subtle)",
                  "border-color": "var(--accent)",
                }}
              >
                <div class="text-[12px] font-semibold" style={{ color: "var(--accent)" }}>
                  {t("addRemote")}
                </div>
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div>
                    <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                      {t("remoteName")}
                    </label>
                    <input
                      ref={addNameInputRef}
                      class="glass-input w-full font-mono text-[12px]"
                      placeholder={hasOrigin() ? "upstream" : "origin"}
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck={false}
                      autocorrect="off"
                      value={newName()}
                      onInput={(e) => setNewName(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleAdd();
                      }}
                      autofocus
                    />
                  </div>
                  <div class="sm:col-span-2">
                    <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                      {t("remoteFetchUrl")}
                    </label>
                    <input
                      ref={addUrlInputRef}
                      class="glass-input w-full font-mono text-[12px]"
                      placeholder={t("remoteUrlPlaceholder")}
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck={false}
                      autocorrect="off"
                      value={newUrl()}
                      onInput={(e) => setNewUrl(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleAdd();
                      }}
                    />
                  </div>
                </div>
                <div>
                  <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                    {t("remotePushUrl")}
                  </label>
                  <input
                    class="glass-input w-full font-mono text-[12px]"
                    placeholder={t("remotePushUrlHint")}
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck={false}
                    autocorrect="off"
                    value={newPushUrl()}
                    onInput={(e) => setNewPushUrl(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleAdd();
                    }}
                  />
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label class="flex items-center gap-1.5 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={fetchAfterAdd()}
                      onChange={(e) => setFetchAfterAdd(e.currentTarget.checked)}
                    />
                    <span>{t("remoteFetchAfterAdd")}</span>
                  </label>
                  <div class="flex items-center gap-1.5">
                    <button
                      class="glass-btn !py-1 !px-2.5 text-[12px]"
                      disabled={submitting()}
                      onClick={() => setAdding(false)}
                    >
                      {t("cancel")}
                    </button>
                    <button
                      class="glass-btn glass-btn-primary !py-1 !px-3 text-[12px]"
                      disabled={submitting() || !newName().trim() || !newUrl().trim()}
                      onClick={() => void handleAdd()}
                    >
                      <Check size={12} />
                      <span>{t("confirm")}</span>
                    </button>
                  </div>
                </div>
              </div>
            </Show>

            {/* Empty State */}
            <Show when={remotes().length === 0 && !adding()}>
              <div
                class="flex flex-col items-center justify-center rounded-xl border border-dashed py-8 px-4 text-center"
                style={{ "border-color": "var(--divider)" }}
              >
                <Globe size={24} class="mb-2 opacity-40" />
                <div class="text-[13px] font-medium">{t("remoteEmpty")}</div>
                <div class="mt-1 text-[11.5px] text-[var(--text-secondary)]">
                  {t("remoteEmptyHint")}
                </div>
                <button
                  class="glass-btn glass-btn-primary mt-3 !py-1.5 !px-3 text-[12px]"
                  onClick={() => {
                    setNewName("origin");
                    setAdding(true);
                  }}
                >
                  <Plus size={12} />
                  <span>{t("addRemote")}</span>
                </button>
              </div>
            </Show>

            {/* Existing Remotes */}
            <For each={remotes()}>
              {(rem) => {
                const isEditing = () => editingName() === rem.name;
                const isDeleting = () => confirmDelete() === rem.name;
                const hasCustomPush = () =>
                  Boolean(rem.pushUrl && rem.pushUrl !== rem.fetchUrl);

                return (
                  <div
                    class="rounded-xl border p-3 transition-colors"
                    style={{
                      background: "var(--glass-bg-subtle)",
                      "border-color": isEditing()
                        ? "var(--accent)"
                        : isDeleting()
                        ? "var(--danger)"
                        : "var(--divider)",
                    }}
                  >
                    <Show
                      when={isEditing()}
                      fallback={
                        <div class="space-y-1.5">
                          <div class="flex items-center justify-between gap-2">
                            <div class="flex min-w-0 items-center gap-1.5">
                              <Globe size={13} class="shrink-0 opacity-75" />
                              <span class="truncate font-semibold text-[13px]">
                                {rem.name}
                              </span>
                              <Show when={rem.name === "origin"}>
                                <span
                                  class="rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold uppercase"
                                  style={{
                                    background: "var(--accent-soft)",
                                    color: "var(--accent)",
                                  }}
                                >
                                  {t("badgeDefault")}
                                </span>
                              </Show>
                            </div>
                            <div class="flex shrink-0 items-center gap-1">
                              <button
                                class="glass-btn !p-1.5 text-[11px]"
                                title={t("fetchRemote")}
                                disabled={submitting() || !!busyTask()}
                                onClick={() => void handleFetchOne(rem)}
                              >
                                <RefreshCw size={12} />
                              </button>
                              <button
                                class="glass-btn !p-1.5 text-[11px]"
                                title={t("copyUrl")}
                                onClick={() => void handleCopyUrl(rem.fetchUrl)}
                              >
                                <Copy size={12} />
                              </button>
                              <button
                                class="glass-btn !p-1.5 text-[11px]"
                                title={t("editRemote")}
                                disabled={submitting()}
                                onClick={() => startEdit(rem)}
                              >
                                <Pencil size={12} />
                              </button>
                              <button
                                class="glass-btn !p-1.5 text-[11px] text-[var(--danger)]"
                                title={t("deleteRemote")}
                                disabled={submitting()}
                                onClick={() => {
                                  setEditingName(null);
                                  setConfirmDelete(isDeleting() ? null : rem.name);
                                }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>

                          <div class="space-y-1 text-[11.5px]">
                            <div class="flex items-center gap-2 min-w-0">
                              <span class="w-10 shrink-0 text-[10.5px] uppercase opacity-55">
                                {t("remoteFetchShort")}
                              </span>
                              <span
                                class="truncate font-mono text-[var(--text-secondary)] select-all"
                                title={rem.fetchUrl}
                              >
                                {rem.fetchUrl}
                              </span>
                            </div>
                            <Show when={hasCustomPush()}>
                              <div class="flex items-center gap-2 min-w-0">
                                <span class="w-10 shrink-0 text-[10.5px] uppercase opacity-55">
                                  {t("remotePushShort")}
                                </span>
                                <span
                                  class="truncate font-mono text-[var(--text-secondary)] select-all"
                                  title={rem.pushUrl}
                                >
                                  {rem.pushUrl}
                                </span>
                              </div>
                            </Show>
                          </div>

                          <Show when={isDeleting()}>
                            <div
                              class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[11.5px]"
                              style={{
                                background: "var(--danger-soft)",
                                color: "var(--danger)",
                              }}
                            >
                              <span class="flex-1">{t("remoteConfirmDelete")}</span>
                              <div class="flex shrink-0 items-center gap-1.5">
                                <button
                                  class="glass-btn !py-1 !px-2 text-[11px]"
                                  disabled={submitting()}
                                  onClick={() => setConfirmDelete(null)}
                                >
                                  {t("cancel")}
                                </button>
                                <button
                                  class="glass-btn !py-1 !px-2.5 text-[11px] font-semibold"
                                  style={{
                                    background: "var(--danger)",
                                    color: "#fff",
                                    "border-color": "transparent",
                                  }}
                                  disabled={submitting()}
                                  onClick={() => void handleRemove(rem.name)}
                                >
                                  {t("deleteRemote")}
                                </button>
                              </div>
                            </div>
                          </Show>
                        </div>
                      }
                    >
                      {/* Inline Edit Form */}
                      <div class="space-y-2.5">
                        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <div>
                            <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                              {t("remoteName")}
                            </label>
                            <input
                              ref={editNameInputRef}
                              class="glass-input w-full font-mono text-[12px]"
                              autocomplete="off"
                              autocapitalize="off"
                              spellcheck={false}
                              autocorrect="off"
                              value={editName()}
                              onInput={(e) => setEditName(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void handleSaveEdit(rem);
                              }}
                              autofocus
                            />
                          </div>
                          <div class="sm:col-span-2">
                            <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                              {t("remoteFetchUrl")}
                            </label>
                            <input
                              class="glass-input w-full font-mono text-[12px]"
                              placeholder={t("remoteUrlPlaceholder")}
                              autocomplete="off"
                              autocapitalize="off"
                              spellcheck={false}
                              autocorrect="off"
                              value={editUrl()}
                              onInput={(e) => setEditUrl(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void handleSaveEdit(rem);
                              }}
                            />
                          </div>
                        </div>
                        <div>
                          <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                            {t("remotePushUrl")}
                          </label>
                          <input
                            class="glass-input w-full font-mono text-[12px]"
                            placeholder={t("remotePushUrlHint")}
                            autocomplete="off"
                            autocapitalize="off"
                            spellcheck={false}
                            autocorrect="off"
                            value={editPushUrl()}
                            onInput={(e) => setEditPushUrl(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void handleSaveEdit(rem);
                            }}
                          />
                        </div>
                        <div class="flex justify-end gap-1.5 pt-1">
                          <button
                            class="glass-btn !py-1 !px-2.5 text-[12px]"
                            disabled={submitting()}
                            onClick={() => setEditingName(null)}
                          >
                            {t("cancel")}
                          </button>
                          <button
                            class="glass-btn glass-btn-primary !py-1 !px-3 text-[12px]"
                            disabled={
                              submitting() || !editName().trim() || !editUrl().trim()
                            }
                            onClick={() => void handleSaveEdit(rem)}
                          >
                            <Check size={12} />
                            <span>{t("save")}</span>
                          </button>
                        </div>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>

          {/* Footer */}
          <div
            class="mt-3 flex justify-end border-t pt-2.5"
            style={{ "border-color": "var(--divider)" }}
          >
            <button class="glass-btn !px-3.5 text-[12px]" onClick={handleClose}>
              {t("close")}
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
}

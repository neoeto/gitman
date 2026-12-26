import { createEffect, createMemo, createSignal, Show } from "solid-js";
import {
  ChevronRight,
  CloudDownload,
  Eye,
  EyeOff,
  FolderOpen,
  GitBranch,
  KeyRound,
  Lock,
  ShieldCheck,
  X,
} from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { ipc } from "@/lib/ipc";
import type { GitAuthInput } from "@/lib/types";
import {
  busyTask,
  cloneModalOpen,
  groups,
  openPathAsTab,
  runRemoteWithAuth,
  setCloneModalOpen,
  t,
} from "@/stores/appStore";
import { GlassSelect, type GlassSelectOption } from "@/components/common/GlassSelect";

const LAST_CLONE_PARENT_KEY = "gitman:lastCloneParentDir";

function deriveRepoNameFromUrl(raw: string): string {
  const clean = raw
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/[\\/]+$/, "")
    .replace(/\.git$/i, "");
  if (!clean) return "";
  const seg = clean.split(/[/:\\]/).filter(Boolean).pop() ?? "";
  return seg.replace(/[^a-zA-Z0-9._-]/g, "-");
}

function isPlausibleGitUrl(raw: string): boolean {
  const u = raw.trim();
  if (!u || u.startsWith("-") || /\s/.test(u)) return false;
  if (/^(https?|ssh|git|file):\/\/.+/i.test(u)) return true;
  if (/^[a-zA-Z0-9._-]+@[^:/\s]+:[^\s]+$/.test(u)) return true;
  if (/^(\/|[a-zA-Z]:[\\/]|~\/).+/.test(u)) return true;
  return false;
}

function isSshUrl(raw: string): boolean {
  const u = raw.trim();
  return /^ssh:\/\//i.test(u) || /^[a-zA-Z0-9._-]+@[^:/\s]+:[^\s]+$/.test(u);
}

export function CloneModal() {
  let urlInputRef: HTMLInputElement | undefined;
  const [url, setUrl] = createSignal("");
  const [parentDir, setParentDir] = createSignal(
    (() => {
      try {
        return window.localStorage.getItem(LAST_CLONE_PARENT_KEY) ?? "";
      } catch {
        return "";
      }
    })()
  );
  const [folderName, setFolderName] = createSignal("");
  const [folderEdited, setFolderEdited] = createSignal(false);
  const [branch, setBranch] = createSignal("");
  const [depth, setDepth] = createSignal<string>("full");
  const [recurseSubmodules, setRecurseSubmodules] = createSignal(false);
  const [targetGroupId, setTargetGroupId] = createSignal<string>("");

  // Optional upfront authentication section
  const [authOpen, setAuthOpen] = createSignal(false);
  const [authMode, setAuthMode] = createSignal<"https" | "ssh">("https");
  const [authModeTouched, setAuthModeTouched] = createSignal(false);
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [showPassword, setShowPassword] = createSignal(false);
  const [saveCreds, setSaveCreds] = createSignal(true);
  const [sshKeyPath, setSshKeyPath] = createSignal("");
  const [sshPassphrase, setSshPassphrase] = createSignal("");
  const [showPassphrase, setShowPassphrase] = createSignal(false);
  const [acceptNewHostKey, setAcceptNewHostKey] = createSignal(false);

  // Auto-focus URL input when modal opens
  createEffect(() => {
    if (!cloneModalOpen()) return;
    requestAnimationFrame(() => urlInputRef?.focus());
  });

  // Auto-sync folder name and auth mode from URL
  createEffect(() => {
    const raw = url();
    const derived = deriveRepoNameFromUrl(raw);
    if (!folderEdited()) {
      setFolderName(derived);
    }
    if (!authModeTouched() && raw.trim().length > 0) {
      setAuthMode(isSshUrl(raw) ? "ssh" : "https");
    }
  });

  const urlValid = createMemo(() => {
    const u = url().trim();
    return u.length === 0 || isPlausibleGitUrl(u);
  });

  const effectiveFolderName = createMemo(
    () => folderName().trim() || deriveRepoNameFromUrl(url())
  );

  const targetPreview = createMemo(() => {
    const pd = parentDir().trim().replace(/[\\/]+$/, "");
    const fn = effectiveFolderName();
    if (!pd) return "";
    if (!fn) return pd;
    const sep = pd.includes("\\") ? "\\" : "/";
    return `${pd}${sep}${fn}`;
  });

  const canSubmit = createMemo(
    () =>
      !busyTask() &&
      isPlausibleGitUrl(url()) &&
      parentDir().trim().length > 0 &&
      effectiveFolderName().length > 0
  );

  const depthOptions = createMemo<GlassSelectOption[]>(() => [
    { value: "full", label: t("cloneDepthFull") },
    { value: "1", label: t("cloneDepth1") },
    { value: "10", label: t("cloneDepth10") },
    { value: "50", label: t("cloneDepth50") },
  ]);

  const groupOptions = createMemo<GlassSelectOption[]>(() => [
    { value: "", label: t("ungrouped") },
    ...groups().map((g) => ({ value: g.id, label: g.name })),
  ]);

  const pickParent = async () => {
    const sel = await open({
      directory: true,
      multiple: false,
      defaultPath: parentDir().trim() || undefined,
    });
    if (typeof sel === "string") {
      setParentDir(sel);
      try {
        window.localStorage.setItem(LAST_CLONE_PARENT_KEY, sel);
      } catch {
        // ignore storage errors
      }
    }
  };

  const pickSshKey = async () => {
    const sel = await open({ directory: false, multiple: false });
    if (typeof sel === "string") {
      setSshKeyPath(sel);
    }
  };

  const buildInitialAuth = (): GitAuthInput | null => {
    if (authMode() === "https") {
      if (!username().trim() && !password()) return null;
      return {
        username: username().trim() || null,
        password: password() || null,
        saveCredentials: saveCreds(),
      };
    }
    if (!sshKeyPath().trim() && !sshPassphrase() && !acceptNewHostKey()) {
      return null;
    }
    return {
      sshKeyPath: sshKeyPath().trim() || null,
      sshPassphrase: sshPassphrase() || null,
      acceptNewHostKey: acceptNewHostKey(),
      saveCredentials: saveCreds(),
    };
  };

  const resetAndClose = () => {
    setCloneModalOpen(false);
    setUrl("");
    setFolderName("");
    setFolderEdited(false);
    setBranch("");
    setDepth("full");
    setRecurseSubmodules(false);
    setTargetGroupId("");
    setAuthOpen(false);
    setAuthMode("https");
    setAuthModeTouched(false);
    setUsername("");
    setPassword("");
    setShowPassword(false);
    setSaveCreds(true);
    setSshKeyPath("");
    setSshPassphrase("");
    setShowPassphrase(false);
    setAcceptNewHostKey(false);
  };

  const submit = async (e?: Event) => {
    e?.preventDefault();
    if (!canSubmit()) return;
    const u = url().trim();
    const target = targetPreview();
    const pd = parentDir().trim();
    const b = branch().trim() || null;
    const d = depth() === "full" ? null : Number(depth());
    const sub = recurseSubmodules();
    const gid = targetGroupId() || null;
    const initialAuth = buildInitialAuth();
    const label = `${t("cloneRepo")} ${effectiveFolderName()}`;

    try {
      window.localStorage.setItem(LAST_CLONE_PARENT_KEY, pd);
    } catch {
      // ignore
    }

    resetAndClose();
    await runRemoteWithAuth(
      label,
      u,
      async (jobId, push, auth) => {
        await ipc.cloneRepository(
          jobId,
          u,
          target,
          { branch: b, depth: d, recurseSubmodules: sub, auth },
          push
        );
        await openPathAsTab(target, false, gid);
      },
      initialAuth
    );
  };

  return (
    <Show when={cloneModalOpen()}>
      <div
        class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) resetAndClose();
        }}
      >
        <form
          class="modal-card glass-float glass-refract-rim flex max-h-[88vh] w-full max-w-lg flex-col rounded-2xl p-4"
          onSubmit={(e) => void submit(e)}
        >
          <div class="mb-3 flex shrink-0 items-center justify-between">
            <h3 class="flex items-center gap-2 text-[14.5px] font-semibold">
              <CloudDownload size={16} style={{ color: "var(--accent)" }} />
              {t("cloneFromUrl")}
            </h3>
            <button
              type="button"
              class="glass-btn !p-1"
              onClick={resetAndClose}
              title={t("close")}
            >
              <X size={14} />
            </button>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto space-y-3 pr-0.5">
            {/* URL */}
            <div>
              <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("cloneUrlLabel")}
              </label>
              <input
                ref={urlInputRef}
                class="glass-input w-full font-mono text-[12px]"
                placeholder={t("cloneUrlPlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={url()}
                onInput={(e) => setUrl(e.currentTarget.value)}
                autofocus
              />
              <Show when={!urlValid()}>
                <div class="mt-1 text-[11px]" style={{ color: "var(--danger)" }}>
                  {t("cloneUrlInvalid")}
                </div>
              </Show>
            </div>

            {/* Parent Dir */}
            <div>
              <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("cloneParentDirLabel")}
              </label>
              <div class="flex gap-1.5">
                <input
                  class="glass-input flex-1 font-mono text-[12px]"
                  placeholder={t("cloneParentDirPlaceholder")}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={parentDir()}
                  onInput={(e) => setParentDir(e.currentTarget.value)}
                />
                <button
                  type="button"
                  class="glass-btn !px-2.5 text-[11.5px] shrink-0"
                  onClick={() => void pickParent()}
                >
                  <FolderOpen size={12.5} />
                  <span>{t("cloneBrowse")}</span>
                </button>
              </div>
            </div>

            {/* Folder Name */}
            <div>
              <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("cloneFolderNameLabel")}
              </label>
              <input
                class="glass-input w-full font-mono text-[12px]"
                placeholder={t("cloneFolderNamePlaceholder")}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={folderName()}
                onInput={(e) => {
                  const v = e.currentTarget.value;
                  setFolderName(v);
                  setFolderEdited(v.trim().length > 0);
                }}
              />
              <Show when={targetPreview()}>
                <div
                  class="mt-1.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-mono text-[var(--text-secondary)]"
                  style={{ background: "var(--glass-pill-bg)" }}
                >
                  <span class="shrink-0 text-[var(--text-muted)]">{t("cloneTargetPreview")}:</span>
                  <span class="truncate select-text">{targetPreview()}</span>
                </div>
              </Show>
            </div>

            {/* Optional Branch + Clone Depth */}
            <div class="grid grid-cols-2 gap-2.5">
              <div>
                <label class="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
                  <GitBranch size={11.5} class="opacity-70" />
                  <span>{t("cloneBranchLabel")}</span>
                </label>
                <input
                  class="glass-input w-full text-[12px]"
                  placeholder={t("cloneBranchPlaceholder")}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={branch()}
                  onInput={(e) => setBranch(e.currentTarget.value)}
                />
              </div>

              <div>
                <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                  {t("cloneDepthLabel")}
                </label>
                <GlassSelect
                  class="w-full"
                  size="md"
                  value={depth()}
                  options={depthOptions()}
                  onChange={setDepth}
                />
              </div>
            </div>

            {/* Optional Target Group */}
            <Show when={groups().length > 0}>
              <div>
                <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                  {t("cloneTargetGroupLabel")}
                </label>
                <GlassSelect
                  class="w-full"
                  size="md"
                  value={targetGroupId()}
                  options={groupOptions()}
                  onChange={setTargetGroupId}
                />
              </div>
            </Show>

            {/* Recurse submodules */}
            <label class="flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={recurseSubmodules()}
                onChange={(e) => setRecurseSubmodules(e.currentTarget.checked)}
              />
              <span>{t("cloneRecurseSubmodules")}</span>
            </label>

            {/* Collapsible Authentication Section */}
            <div
              class="rounded-xl border overflow-hidden"
              style={{
                "border-color": "var(--divider)",
                background: "var(--glass-bg-subtle)",
              }}
            >
              <button
                type="button"
                class="flex w-full items-center justify-between px-3 py-2 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                onClick={() => setAuthOpen((v) => !v)}
              >
                <span class="flex items-center gap-1.5">
                  <KeyRound size={12.5} style={{ color: "var(--accent)" }} />
                  <span>{t("authSectionTitle")}</span>
                </span>
                <ChevronRight
                  size={13}
                  class={`chevron-rot opacity-65 ${authOpen() ? "open" : ""}`}
                />
              </button>

              <Show when={authOpen()}>
                <div
                  class="accordion-enter border-t px-3 py-2.5 space-y-2.5"
                  style={{ "border-color": "var(--divider)" }}
                >
                  <div class="glass-panel inline-flex w-full items-center gap-1 rounded-xl p-0.5">
                    <button
                      type="button"
                      class={`glass-pill-tab flex-1 justify-center !py-1 text-[11px] ${
                        authMode() === "https" ? "active" : ""
                      }`}
                      onClick={() => {
                        setAuthMode("https");
                        setAuthModeTouched(true);
                      }}
                    >
                      <Lock size={11.5} />
                      <span>{t("authHttpsTab")}</span>
                    </button>
                    <button
                      type="button"
                      class={`glass-pill-tab flex-1 justify-center !py-1 text-[11px] ${
                        authMode() === "ssh" ? "active" : ""
                      }`}
                      onClick={() => {
                        setAuthMode("ssh");
                        setAuthModeTouched(true);
                      }}
                    >
                      <KeyRound size={11.5} />
                      <span>{t("authSshTab")}</span>
                    </button>
                  </div>

                  <Show
                    when={authMode() === "https"}
                    fallback={
                      <div class="space-y-2">
                        <div>
                          <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                            {t("authSshKeyLabel")}
                          </label>
                          <div class="flex gap-1.5">
                            <input
                              class="glass-input flex-1 !py-1 font-mono text-[11.5px]"
                              placeholder={t("authSshKeyPlaceholder")}
                              autocomplete="off"
                              autocapitalize="off"
                              spellcheck={false}
                              autocorrect="off"
                              value={sshKeyPath()}
                              onInput={(e) => setSshKeyPath(e.currentTarget.value)}
                            />
                            <button
                              type="button"
                              class="glass-btn !py-1 !px-2 text-[11px] shrink-0"
                              onClick={() => void pickSshKey()}
                            >
                              {t("cloneBrowse")}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                            {t("authSshPassphraseLabel")}
                          </label>
                          <div class="relative flex items-center">
                            <input
                              type={showPassphrase() ? "text" : "password"}
                              class="glass-input w-full !py-1 pr-7 text-[11.5px]"
                              placeholder={t("authSshPassphrasePlaceholder")}
                              autocomplete="off"
                              autocapitalize="off"
                              spellcheck={false}
                              autocorrect="off"
                              value={sshPassphrase()}
                              onInput={(e) => setSshPassphrase(e.currentTarget.value)}
                            />
                            <button
                              type="button"
                              class="absolute right-1.5 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                              onClick={() => setShowPassphrase((v) => !v)}
                            >
                              {showPassphrase() ? <EyeOff size={12} /> : <Eye size={12} />}
                            </button>
                          </div>
                        </div>

                        <label class="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={acceptNewHostKey()}
                            onChange={(e) => setAcceptNewHostKey(e.currentTarget.checked)}
                          />
                          <span>{t("authAcceptNewHostKey")}</span>
                        </label>

                        <Show when={sshKeyPath().trim().length > 0}>
                          <label class="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={saveCreds()}
                              onChange={(e) => setSaveCreds(e.currentTarget.checked)}
                            />
                            <span>{t("authSaveSshKeyConfig")}</span>
                          </label>
                        </Show>
                      </div>
                    }
                  >
                    <div class="space-y-2">
                      <div>
                        <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                          {t("authUsernameLabel")}
                        </label>
                        <input
                          class="glass-input w-full !py-1 text-[11.5px]"
                          placeholder={t("authUsernamePlaceholder")}
                          autocomplete="off"
                          autocapitalize="off"
                          spellcheck={false}
                          autocorrect="off"
                          value={username()}
                          onInput={(e) => setUsername(e.currentTarget.value)}
                        />
                      </div>

                      <div>
                        <label class="mb-1 block text-[11px] text-[var(--text-secondary)]">
                          {t("authPasswordLabel")}
                        </label>
                        <div class="relative flex items-center">
                          <input
                            type={showPassword() ? "text" : "password"}
                            class="glass-input w-full !py-1 pr-7 font-mono text-[11.5px]"
                            placeholder={t("authPasswordPlaceholder")}
                            autocomplete="off"
                            autocapitalize="off"
                            spellcheck={false}
                            autocorrect="off"
                            value={password()}
                            onInput={(e) => setPassword(e.currentTarget.value)}
                          />
                          <button
                            type="button"
                            class="absolute right-1.5 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                            onClick={() => setShowPassword((v) => !v)}
                          >
                            {showPassword() ? <EyeOff size={12} /> : <Eye size={12} />}
                          </button>
                        </div>
                      </div>

                      <label class="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveCreds()}
                          onChange={(e) => setSaveCreds(e.currentTarget.checked)}
                        />
                        <span>{t("authSaveCredentials")}</span>
                      </label>
                    </div>
                  </Show>

                  <div class="flex items-start gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                    <ShieldCheck size={12} class="mt-0.5 shrink-0 opacity-75" />
                    <span>{t("authSecurityHint")}</span>
                  </div>
                </div>
              </Show>
            </div>
          </div>

          {/* Footer */}
          <div
            class="mt-3 flex shrink-0 justify-end gap-2 pt-2.5 border-t"
            style={{ "border-color": "var(--divider)" }}
          >
            <button type="button" class="glass-btn" onClick={resetAndClose}>
              {t("cancel")}
            </button>
            <button
              type="submit"
              class="glass-btn glass-btn-primary"
              disabled={!canSubmit()}
            >
              <CloudDownload size={13} />
              <span>{t("cloneStartAction")}</span>
            </button>
          </div>
        </form>
      </div>
    </Show>
  );
}

import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";
import { Portal } from "solid-js/web";
import { Eye, EyeOff, FolderOpen, KeyRound, Lock, ShieldCheck, X } from "lucide-solid";
import { open } from "@tauri-apps/plugin-dialog";
import { activeAuthPrompt, resolveAuthPrompt } from "@/stores/authStore";
import { t } from "@/stores/appStore";

export function AuthHost() {
  let usernameInputRef: HTMLInputElement | undefined;
  let passwordInputRef: HTMLInputElement | undefined;
  let sshKeyInputRef: HTMLInputElement | undefined;
  const [mode, setMode] = createSignal<"https" | "ssh">("https");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [showPassword, setShowPassword] = createSignal(false);
  const [saveCreds, setSaveCreds] = createSignal(true);
  const [sshKeyPath, setSshKeyPath] = createSignal("");
  const [sshPassphrase, setSshPassphrase] = createSignal("");
  const [showPassphrase, setShowPassphrase] = createSignal(false);
  const [acceptNewHostKey, setAcceptNewHostKey] = createSignal(false);

  createEffect(() => {
    const req = activeAuthPrompt();
    if (!req) return;

    const isSsh = req.authKind === "ssh" || req.authKind === "ssh_host_key";
    setMode(isSsh ? "ssh" : "https");
    setUsername(req.initialAuth?.username ?? "");
    setPassword("");
    setShowPassword(false);
    setSaveCreds(req.initialAuth?.saveCredentials ?? true);
    setSshKeyPath(req.initialAuth?.sshKeyPath ?? "");
    setSshPassphrase("");
    setShowPassphrase(false);
    setAcceptNewHostKey(
      req.authKind === "ssh_host_key" || Boolean(req.initialAuth?.acceptNewHostKey)
    );

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        resolveAuthPrompt(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  createEffect(() => {
    const req = activeAuthPrompt();
    if (!req) return;
    const currentMode = mode();
    requestAnimationFrame(() => {
      if (currentMode === "https") {
        if (untrack(username).trim()) {
          passwordInputRef?.focus();
        } else {
          usernameInputRef?.focus();
        }
      } else {
        sshKeyInputRef?.focus();
      }
    });
  });

  const pickSshKey = async () => {
    const sel = await open({ directory: false, multiple: false });
    if (typeof sel === "string") {
      setSshKeyPath(sel);
    }
  };

  const canSubmit = () => {
    if (mode() === "https") {
      return username().trim().length > 0 || password().length > 0;
    }
    return (
      sshKeyPath().trim().length > 0 ||
      sshPassphrase().length > 0 ||
      acceptNewHostKey()
    );
  };

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    if (!canSubmit()) return;
    if (mode() === "https") {
      resolveAuthPrompt({
        username: username().trim() || null,
        password: password() || null,
        saveCredentials: saveCreds(),
      });
    } else {
      resolveAuthPrompt({
        sshKeyPath: sshKeyPath().trim() || null,
        sshPassphrase: sshPassphrase() || null,
        acceptNewHostKey: acceptNewHostKey(),
        saveCredentials: saveCreds(),
      });
    }
  };

  const hintText = (kind: "https" | "ssh" | "ssh_host_key") => {
    switch (kind) {
      case "ssh_host_key":
        return t("authHintHostKey");
      case "ssh":
        return t("authHintSsh");
      default:
        return t("authHintHttps");
    }
  };

  return (
    <Show when={activeAuthPrompt()}>
      {(req) => (
        <Portal>
          <div
            class="modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-black/38 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) resolveAuthPrompt(null);
            }}
          >
            <form
              class="modal-card glass-float glass-refract-rim w-full max-w-md rounded-2xl p-4 space-y-3"
              onSubmit={handleSubmit}
            >
              <div class="flex items-center justify-between gap-2">
                <h3 class="flex items-center gap-2 text-[14.5px] font-semibold">
                  <KeyRound size={16} style={{ color: "var(--accent)" }} />
                  <span>{req().title ?? t("authModalTitle")}</span>
                </h3>
                <button
                  type="button"
                  class="glass-btn !p-1"
                  onClick={() => resolveAuthPrompt(null)}
                  title={t("close")}
                >
                  <X size={14} />
                </button>
              </div>

              {/* Target + Hint */}
              <div
                class="rounded-xl px-3 py-2 text-[11.5px] space-y-1"
                style={{ background: "var(--glass-pill-bg)" }}
              >
                <Show when={req().target}>
                  <div class="font-mono text-[11px] font-medium truncate text-[var(--accent)]">
                    {req().target}
                  </div>
                </Show>
                <div class="text-[var(--text-secondary)]">{hintText(req().authKind)}</div>
              </div>

              {/* Auth Mode Switcher */}
              <div class="glass-panel inline-flex w-full items-center gap-1 rounded-xl p-1">
                <button
                  type="button"
                  class={`glass-pill-tab flex-1 justify-center text-[11.5px] ${
                    mode() === "https" ? "active" : ""
                  }`}
                  onClick={() => setMode("https")}
                >
                  <Lock size={12} />
                  <span>{t("authHttpsTab")}</span>
                </button>
                <button
                  type="button"
                  class={`glass-pill-tab flex-1 justify-center text-[11.5px] ${
                    mode() === "ssh" ? "active" : ""
                  }`}
                  onClick={() => setMode("ssh")}
                >
                  <KeyRound size={12} />
                  <span>{t("authSshTab")}</span>
                </button>
              </div>

              <Show
                when={mode() === "https"}
                fallback={
                  <div class="space-y-2.5">
                    <div>
                      <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                        {t("authSshKeyLabel")}
                      </label>
                      <div class="flex gap-1.5">
                        <input
                          ref={sshKeyInputRef}
                          class="glass-input flex-1 font-mono text-[12px]"
                          placeholder={t("authSshKeyPlaceholder")}
                          autocomplete="off"
                          autocapitalize="off"
                          spellcheck={false}
                          autocorrect="off"
                          value={sshKeyPath()}
                          onInput={(e) => setSshKeyPath(e.currentTarget.value)}
                          autofocus
                        />
                        <button
                          type="button"
                          class="glass-btn !px-2.5 text-[11.5px] shrink-0"
                          onClick={() => void pickSshKey()}
                        >
                          <FolderOpen size={12.5} />
                          <span>{t("cloneBrowse")}</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                        {t("authSshPassphraseLabel")}
                      </label>
                      <div class="relative flex items-center">
                        <input
                          type={showPassphrase() ? "text" : "password"}
                          class="glass-input w-full pr-8 text-[12px]"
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
                          class="absolute right-2 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                          onClick={() => setShowPassphrase((v) => !v)}
                        >
                          {showPassphrase() ? <EyeOff size={13} /> : <Eye size={13} />}
                        </button>
                      </div>
                    </div>

                    <label class="flex items-center gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={acceptNewHostKey()}
                        onChange={(e) => setAcceptNewHostKey(e.currentTarget.checked)}
                      />
                      <span>{t("authAcceptNewHostKey")}</span>
                    </label>

                    <Show when={sshKeyPath().trim().length > 0}>
                      <label class="flex items-center gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none">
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
                <div class="space-y-2.5">
                  <div>
                    <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                      {t("authUsernameLabel")}
                    </label>
                    <input
                      ref={usernameInputRef}
                      class="glass-input w-full text-[12px]"
                      placeholder={t("authUsernamePlaceholder")}
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck={false}
                      autocorrect="off"
                      value={username()}
                      onInput={(e) => setUsername(e.currentTarget.value)}
                      autofocus
                    />
                  </div>

                  <div>
                    <label class="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                      {t("authPasswordLabel")}
                    </label>
                    <div class="relative flex items-center">
                      <input
                        ref={passwordInputRef}
                        type={showPassword() ? "text" : "password"}
                        class="glass-input w-full pr-8 font-mono text-[12px]"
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
                        class="absolute right-2 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                        onClick={() => setShowPassword((v) => !v)}
                      >
                        {showPassword() ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                  </div>

                  <label class="flex items-center gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none">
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
                <ShieldCheck size={13} class="mt-0.5 shrink-0 opacity-75" />
                <span>{t("authSecurityHint")}</span>
              </div>

              <div
                class="flex justify-end gap-2 pt-2 border-t"
                style={{ "border-color": "var(--divider)" }}
              >
                <button
                  type="button"
                  class="glass-btn"
                  onClick={() => resolveAuthPrompt(null)}
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  class="glass-btn glass-btn-primary"
                  disabled={!canSubmit()}
                >
                  <KeyRound size={13} />
                  <span>{t("authRetryAction")}</span>
                </button>
              </div>
            </form>
          </div>
        </Portal>
      )}
    </Show>
  );
}

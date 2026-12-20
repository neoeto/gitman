import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Tag, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { activeRepoPath, handleError, notify, remotes, t } from "@/stores/appStore";

export interface CreateTagTarget {
  oid: string;
  shortOid: string;
  summary: string;
}

interface CreateTagModalProps {
  target: CreateTagTarget | null;
  onClose: () => void;
  onCreated: () => void | Promise<void>;
}

export function CreateTagModal(props: CreateTagModalProps) {
  let nameInputRef: HTMLInputElement | undefined;
  const [name, setName] = createSignal("");
  const [message, setMessage] = createSignal("");
  const [pushAfter, setPushAfter] = createSignal(false);
  const [saving, setSaving] = createSignal(false);

  const defaultRemote = () =>
    remotes().find((r) => r.name === "origin")?.name ?? remotes()[0]?.name ?? null;

  createEffect(() => {
    const tgt = props.target;
    if (!tgt) {
      setSaving(false);
      return;
    }
    setName("");
    setMessage("");
    setPushAfter(false);

    requestAnimationFrame(() => nameInputRef?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving()) {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  const handleSubmit = async () => {
    const p = activeRepoPath();
    const tgt = props.target;
    const tagName = name().trim();
    if (!p || !tgt || !tagName || saving()) return;

    setSaving(true);
    try {
      const msg = message().trim() || null;
      await ipc.createTag(p, tagName, tgt.oid, msg);
      const rem = defaultRemote();
      if (pushAfter() && rem) {
        await ipc.pushTag(p, rem, tagName);
      }
      props.onClose();
      notify(
        "success",
        pushAfter() && rem
          ? `${t("tagCreated")}: ${tagName} → ${rem}`
          : `${t("tagCreated")}: ${tagName}`
      );
      await props.onCreated();
    } catch (err) {
      handleError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Show when={props.target}>
      {(tgt) => (
        <Portal>
          <div
            class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !saving()) props.onClose();
            }}
          >
            <div class="modal-card glass-float glass-refract-rim flex w-full max-w-md flex-col gap-3 rounded-2xl p-4">
              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-2">
                  <Tag size={15} class="shrink-0" style={{ color: "var(--warning)" }} />
                  <h3 class="truncate text-[14.5px] font-semibold">
                    {t("createTagDialogTitle")}
                  </h3>
                  <span
                    class="shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                    style={{ background: "var(--warning-soft)", color: "var(--warning)" }}
                  >
                    {tgt().shortOid}
                  </span>
                </div>
                <button
                  type="button"
                  class="glass-btn !p-1 shrink-0"
                  disabled={saving()}
                  onClick={() => props.onClose()}
                >
                  <X size={14} />
                </button>
              </div>

              <div
                class="rounded-xl px-3 py-1.5 text-[11.5px] text-[var(--text-secondary)] truncate"
                style={{
                  background: "var(--glass-bg-subtle)",
                  border: "1px solid var(--divider)",
                }}
                title={tgt().summary}
              >
                {tgt().summary}
              </div>

              <div class="flex flex-col gap-1">
                <label class="text-[11.5px] font-medium text-[var(--text-secondary)]">
                  {t("tagNameLabel")}
                </label>
                <input
                  ref={nameInputRef}
                  class="glass-input w-full text-[12.5px] font-mono"
                  placeholder={t("tagNamePlaceholder")}
                  disabled={saving()}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={name()}
                  onInput={(e) => setName(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                />
              </div>

              <div class="flex flex-col gap-1">
                <label class="text-[11.5px] font-medium text-[var(--text-secondary)]">
                  {t("tagMessageLabel")}
                </label>
                <textarea
                  class="glass-input w-full resize-y text-[12px]"
                  rows={3}
                  placeholder={t("tagMessagePlaceholder")}
                  disabled={saving()}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  autocorrect="off"
                  value={message()}
                  onInput={(e) => setMessage(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                />
              </div>

              <Show when={defaultRemote()}>
                {(rem) => (
                  <label class="flex items-center gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={pushAfter()}
                      disabled={saving()}
                      onChange={(e) => setPushAfter(e.currentTarget.checked)}
                    />
                    <span>
                      {t("tagPushAfterCreate")} ({rem()})
                    </span>
                  </label>
                )}
              </Show>

              <div
                class="mt-1 flex justify-end gap-2 border-t pt-3"
                style={{ "border-color": "var(--divider)" }}
              >
                <button
                  type="button"
                  class="glass-btn"
                  disabled={saving()}
                  onClick={() => props.onClose()}
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  class="glass-btn glass-btn-primary"
                  disabled={saving() || !name().trim()}
                  onClick={() => void handleSubmit()}
                >
                  {t("createTag")}
                </button>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </Show>
  );
}

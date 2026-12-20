import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { GitMerge, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import type { GraphRow, SquashCommitsResult } from "@/lib/types";
import { activeRepoPath, handleError, notify, t } from "@/stores/appStore";

interface SquashCommitsModalProps {
  /** Selected commits ordered oldest-first */
  rows: GraphRow[] | null;
  onClose: () => void;
  onSquashed: (result: SquashCommitsResult) => void | Promise<void>;
}

export function SquashCommitsModal(props: SquashCommitsModalProps) {
  let summaryRef: HTMLInputElement | undefined;
  const [summary, setSummary] = createSignal("");
  const [body, setBody] = createSignal("");
  const [saving, setSaving] = createSignal(false);

  createEffect(() => {
    const list = props.rows;
    if (!list || list.length < 2) {
      setSaving(false);
      return;
    }

    // Oldest commit summary becomes default subject; remaining commits populate editable body
    const first = list[0];
    const rest = list.slice(1);
    setSummary(first.summary);
    setBody(rest.map((r) => `- ${r.summary}`).join("\n"));

    requestAnimationFrame(() => {
      summaryRef?.focus();
      summaryRef?.select();
    });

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
    const list = props.rows;
    const sum = summary().trim();
    if (!p || !list || list.length < 2 || !sum || saving()) return;

    const b = body().replace(/\r\n/g, "\n").trimEnd();
    const message = b.trim().length > 0 ? `${sum}\n\n${b}` : sum;

    setSaving(true);
    try {
      const res = await ipc.squashCommits(
        p,
        list.map((r) => r.oid),
        message
      );
      props.onClose();
      notify(
        "success",
        `${t("squashDone").replace("{count}", String(res.squashedCount))} (${res.newOid.slice(0, 7)})`
      );
      await props.onSquashed(res);
    } catch (err) {
      handleError(err);
    } finally {
      setSaving(false);
    }
  };

  const onEditorKeyDown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmit();
    }
  };

  return (
    <Show when={props.rows && props.rows.length >= 2}>
      <Portal>
        <div
          class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving()) props.onClose();
          }}
        >
          <div class="modal-card glass-float glass-refract-rim flex w-full max-w-lg flex-col gap-3 rounded-2xl p-4">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <GitMerge size={15} style={{ color: "var(--purple)" }} />
                <h3 class="text-[14.5px] font-semibold">{t("squashCommitsTitle")}</h3>
                <span
                  class="rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                  style={{ background: "var(--purple-soft)", color: "var(--purple)" }}
                >
                  {props.rows?.length}
                </span>
              </div>
              <button
                type="button"
                class="glass-btn !p-1"
                disabled={saving()}
                onClick={() => props.onClose()}
              >
                <X size={14} />
              </button>
            </div>

            <p class="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              {t("squashCommitsDesc").replace("{count}", String(props.rows?.length ?? 0))}
            </p>

            {/* Preview of commits being squashed */}
            <div
              class="max-h-28 overflow-y-auto rounded-xl p-2 space-y-1 text-[11px]"
              style={{
                background: "var(--glass-bg-subtle)",
                border: "1px solid var(--divider)",
              }}
            >
              <For each={props.rows ?? []}>
                {(r) => (
                  <div class="flex items-center gap-2">
                    <span class="shrink-0 font-mono text-[var(--accent)]">{r.shortOid}</span>
                    <span class="truncate text-[var(--text-primary)]">{r.summary}</span>
                  </div>
                )}
              </For>
            </div>

            <div class="flex flex-col gap-1">
              <label class="text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("commitSummary")}
              </label>
              <input
                ref={summaryRef}
                class="glass-input w-full text-[12.5px] font-medium"
                placeholder={t("commitSummary")}
                disabled={saving()}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={summary()}
                onInput={(e) => setSummary(e.currentTarget.value)}
                onKeyDown={onEditorKeyDown}
              />
            </div>

            <div class="flex flex-col gap-1">
              <label class="text-[11.5px] font-medium text-[var(--text-secondary)]">
                {t("commitBody")}
              </label>
              <textarea
                class="glass-input w-full resize-y text-[12px] leading-relaxed"
                rows={5}
                placeholder={t("commitBody")}
                disabled={saving()}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                autocorrect="off"
                value={body()}
                onInput={(e) => setBody(e.currentTarget.value)}
                onKeyDown={onEditorKeyDown}
              />
            </div>

            <div
              class="mt-1 flex items-center justify-between gap-2 border-t pt-3"
              style={{ "border-color": "var(--divider)" }}
            >
              <span class="text-[10.5px] text-[var(--text-muted)]">
                {t("editCommitShortcutHint")}
              </span>
              <div class="flex items-center gap-2">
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
                  disabled={saving() || !summary().trim()}
                  onClick={() => void handleSubmit()}
                >
                  {saving() ? t("squashing") : t("squashCommitsAction")}
                </button>
              </div>
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  );
}

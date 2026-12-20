import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { AlertTriangle, Info, Pencil, X } from "lucide-solid";
import { ipc } from "@/lib/ipc";
import { formatRelativeTime } from "@/lib/langLoader";
import type { EditCommitMessageInfo, RewordCommitResult } from "@/lib/types";
import { activeRepoPath, handleError, notify, prefs, t } from "@/stores/appStore";

interface EditCommitMessageModalProps {
  oid: string | null;
  onClose: () => void;
  onReworded: (result: RewordCommitResult) => void | Promise<void>;
}

export function EditCommitMessageModal(props: EditCommitMessageModalProps) {
  let summaryInputRef: HTMLInputElement | undefined;
  let loadSeq = 0;

  const [info, setInfo] = createSignal<EditCommitMessageInfo | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [summary, setSummary] = createSignal("");
  const [body, setBody] = createSignal("");
  const [initialSummary, setInitialSummary] = createSignal("");
  const [initialBody, setInitialBody] = createSignal("");

  createEffect(() => {
    const oid = props.oid;
    const repoPath = activeRepoPath();
    if (!oid || !repoPath) {
      setInfo(null);
      setLoading(false);
      setSaving(false);
      return;
    }

    const seq = ++loadSeq;
    setLoading(true);
    setInfo(null);
    setSummary("");
    setBody("");
    setInitialSummary("");
    setInitialBody("");

    void (async () => {
      try {
        const res = await ipc.inspectEditCommitMessage(repoPath, oid);
        if (seq !== loadSeq) return;
        setInfo(res);
        setSummary(res.summary);
        setBody(res.body);
        setInitialSummary(res.summary);
        setInitialBody(res.body);
        if (res.canEdit) {
          requestAnimationFrame(() => {
            summaryInputRef?.focus();
            summaryInputRef?.select();
          });
        }
      } catch (err) {
        if (seq !== loadSeq) return;
        handleError(err);
        props.onClose();
      } finally {
        if (seq === loadSeq) {
          setLoading(false);
        }
      }
    })();
  });

  createEffect(() => {
    if (!props.oid) return;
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

  const composeMessage = () => {
    const sum = summary().trim();
    const b = body().replace(/\r\n/g, "\n").trimEnd();
    return b.trim().length > 0 ? `${sum}\n\n${b}` : sum;
  };

  const isDirty = () => {
    const curSum = summary().trim();
    const curBody = body().replace(/\r\n/g, "\n").trimEnd();
    const origSum = initialSummary().trim();
    const origBody = initialBody().replace(/\r\n/g, "\n").trimEnd();
    return curSum !== origSum || curBody !== origBody;
  };

  const canSubmit = () => {
    const cur = info();
    return (
      !loading() &&
      !saving() &&
      !!cur &&
      cur.canEdit &&
      summary().trim().length > 0 &&
      isDirty()
    );
  };

  const handleSave = async () => {
    const repoPath = activeRepoPath();
    const cur = info();
    if (!repoPath || !cur || !canSubmit()) return;

    setSaving(true);
    try {
      const result = await ipc.rewordCommit(repoPath, cur.oid, composeMessage());
      props.onClose();
      if (result.rewrittenCount === 0) {
        notify("info", t("commitMessageUnchanged"));
      } else {
        notify(
          "success",
          `${t("commitMessageUpdated")} (${result.oldOid.slice(0, 7)} → ${result.newOid.slice(0, 7)})`
        );
      }
      await props.onReworded(result);
    } catch (err) {
      handleError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleEditorKeyDown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSave();
    }
  };

  const blockedMessage = () => {
    const reason = info()?.reason;
    if (reason === "operation_in_progress") return t("editCommitOpInProgress");
    return t("editCommitNotAncestor");
  };

  const rewriteNoticeText = () => {
    const cur = info();
    if (!cur) return "";
    if (cur.isHead || cur.descendantCount === 0) {
      return t("editCommitHeadNotice");
    }
    return t("editCommitRewriteNotice").replace("{count}", String(cur.descendantCount));
  };

  const pushedWarningText = () => {
    const remotes = info()?.pushedRemotes ?? [];
    return t("editCommitPushedWarning").replace("{remotes}", remotes.join(", "));
  };

  return (
    <Show when={props.oid}>
      <Portal>
        <div
          class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/32 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving()) {
              props.onClose();
            }
          }}
        >
          <div class="modal-card glass-float flex w-full max-w-lg flex-col rounded-2xl p-4">
            {/* Header */}
            <div class="mb-3 flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2">
                <Pencil size={15} class="shrink-0" style={{ color: "var(--accent)" }} />
                <h3 class="truncate text-[14.5px] font-semibold">
                  {t("editCommitMessage")}
                </h3>
                <Show when={info()}>
                  {(cur) => (
                    <span
                      class="shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                      style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                    >
                      {cur().shortOid}
                    </span>
                  )}
                </Show>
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

            <Show
              when={!loading()}
              fallback={
                <div class="py-10 text-center text-[12px] text-[var(--text-muted)]">
                  {t("editCommitLoading")}
                </div>
              }
            >
              <Show when={info()}>
                {(cur) => (
                  <div class="flex flex-col gap-2.5">
                    {/* Commit Author & Timestamp meta */}
                    <div class="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>{cur().authorName}</span>
                      <span>{formatRelativeTime(cur().authorTime, prefs().lang)}</span>
                    </div>

                    {/* Blocked / Safety Notices */}
                    <Show
                      when={cur().canEdit}
                      fallback={
                        <div
                          class="flex items-start gap-2 rounded-xl px-3 py-2 text-[11.5px] leading-relaxed"
                          style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
                        >
                          <AlertTriangle size={14} class="mt-0.5 shrink-0" />
                          <span>{blockedMessage()}</span>
                        </div>
                      }
                    >
                      <div
                        class="flex items-start gap-2 rounded-xl px-3 py-2 text-[11.5px] leading-relaxed"
                        style={{ background: "var(--accent-soft)", color: "var(--text-secondary)" }}
                      >
                        <Info size={14} class="mt-0.5 shrink-0" style={{ color: "var(--accent)" }} />
                        <span>{rewriteNoticeText()}</span>
                      </div>

                      <Show when={cur().pushedRemotes.length > 0}>
                        <div
                          class="flex items-start gap-2 rounded-xl px-3 py-2 text-[11.5px] leading-relaxed"
                          style={{ background: "var(--warning-soft)", color: "var(--warning)" }}
                        >
                          <AlertTriangle size={14} class="mt-0.5 shrink-0" />
                          <span>{pushedWarningText()}</span>
                        </div>
                      </Show>
                    </Show>

                    {/* Summary Input */}
                    <div class="flex flex-col gap-1">
                      <div class="flex items-center justify-between">
                        <label class="text-[11.5px] font-medium text-[var(--text-secondary)]">
                          {t("commitSummary")}
                        </label>
                        <span
                          class="font-mono text-[10.5px]"
                          style={{
                            color:
                              summary().trim().length > 72
                                ? "var(--warning)"
                                : "var(--text-muted)",
                          }}
                        >
                          {summary().trim().length}
                        </span>
                      </div>
                      <input
                        ref={summaryInputRef}
                        class="glass-input w-full text-[12.5px] font-medium"
                        placeholder={t("commitSummary")}
                        disabled={!cur().canEdit || saving()}
                        autocomplete="off"
                        autocapitalize="off"
                        spellcheck={false}
                        autocorrect="off"
                        value={summary()}
                        onInput={(e) => setSummary(e.currentTarget.value)}
                        onKeyDown={handleEditorKeyDown}
                      />
                    </div>

                    {/* Body Textarea */}
                    <div class="flex flex-col gap-1">
                      <label class="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        {t("commitBody")}
                      </label>
                      <textarea
                        class="glass-input w-full resize-y text-[12px] leading-relaxed"
                        rows={6}
                        placeholder={t("commitBody")}
                        disabled={!cur().canEdit || saving()}
                        autocomplete="off"
                        autocapitalize="off"
                        spellcheck={false}
                        autocorrect="off"
                        value={body()}
                        onInput={(e) => setBody(e.currentTarget.value)}
                        onKeyDown={handleEditorKeyDown}
                      />
                    </div>

                    {/* Footer */}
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
                          disabled={!canSubmit()}
                          onClick={() => void handleSave()}
                        >
                          {saving() ? t("editCommitSaving") : t("save")}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </Show>
            </Show>
          </div>
        </div>
      </Portal>
    </Show>
  );
}

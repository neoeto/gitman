import { For, Show } from "solid-js";
import { X, AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-solid";
import { dismissToast, toasts } from "@/stores/appStore";

export function ToastHost() {
  return (
    <div class="fixed bottom-9 right-4 z-[9999] flex flex-col gap-2 pointer-events-none max-w-sm">
      <For each={toasts()}>
        {(toast) => (
          <div
            class="glass-float toast-enter pointer-events-auto flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-[12.5px]"
            style={{
              "border-color":
                toast.kind === "error"
                  ? "rgba(220,38,38,0.4)"
                  : toast.kind === "warning"
                  ? "rgba(217,119,6,0.4)"
                  : toast.kind === "success"
                  ? "rgba(22,163,74,0.4)"
                  : undefined,
            }}
          >
            <span class="mt-0.5 shrink-0">
              <Show when={toast.kind === "success"}>
                <CheckCircle2 size={15} style={{ color: "var(--success)" }} />
              </Show>
              <Show when={toast.kind === "error"}>
                <XCircle size={15} style={{ color: "var(--danger)" }} />
              </Show>
              <Show when={toast.kind === "warning"}>
                <AlertTriangle size={15} style={{ color: "var(--warning)" }} />
              </Show>
              <Show when={toast.kind === "info"}>
                <Info size={15} style={{ color: "var(--accent)" }} />
              </Show>
            </span>
            <div class="flex-1 min-w-0 select-text break-words text-[var(--text-primary)]">
              {toast.message}
              <Show when={toast.actionLabel && toast.onAction}>
                <button
                  class="glass-btn glass-btn-primary ml-2 px-2 py-0.5 text-[11px]"
                  onClick={() => {
                    toast.onAction?.();
                    dismissToast(toast.id);
                  }}
                >
                  {toast.actionLabel}
                </button>
              </Show>
            </div>
            <button
              class="shrink-0 opacity-60 hover:opacity-100 cursor-pointer"
              onClick={() => dismissToast(toast.id)}
            >
              <X size={13} />
            </button>
          </div>
        )}
      </For>
    </div>
  );
}

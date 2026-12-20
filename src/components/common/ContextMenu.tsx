import { createEffect, createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";

export type ContextMenuEntry =
  | { kind: "separator" }
  | {
      kind: "item";
      label: string;
      icon?: JSX.Element;
      badge?: string;
      badgeColor?: string;
      badgeBg?: string;
      shortcut?: string;
      accent?: boolean;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    };

export interface ContextMenuHeader {
  badge?: string;
  badgeColor?: string;
  title: string;
}

export interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  header?: ContextMenuHeader;
  items: ContextMenuEntry[];
  onClose: () => void;
}

/**
 * Prevents macOS WKWebView smart word selection when right-clicking or Control-clicking a row.
 */
export function preventContextMenuSelection(e: MouseEvent) {
  if (e.button === 2 || (e.button === 0 && e.ctrlKey)) {
    e.preventDefault();
  }
}

export function ContextMenu(props: ContextMenuProps) {
  let menuRef: HTMLDivElement | undefined;
  const [pos, setPos] = createSignal<{ left: number; top: number }>({ left: 0, top: 0 });

  createEffect(() => {
    if (!props.open) return;
    const targetX = props.x;
    const targetY = props.y;

    setPos({ left: targetX, top: targetY });

    let pointerListenerAttached = false;
    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef && menuRef.contains(e.target as Node)) return;
      props.onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };
    const handleDismiss = () => props.onClose();

    const raf = requestAnimationFrame(() => {
      if (menuRef) {
        const rect = menuRef.getBoundingClientRect();
        const pad = 8;
        let left = targetX;
        let top = targetY;

        if (left + rect.width > window.innerWidth - pad) {
          left = Math.max(pad, window.innerWidth - rect.width - pad);
        }
        if (top + rect.height > window.innerHeight - pad) {
          top = Math.max(pad, targetY - rect.height);
          if (top + rect.height > window.innerHeight - pad) {
            top = Math.max(pad, window.innerHeight - rect.height - pad);
          }
        }
        setPos({ left, top });
      }
      window.addEventListener("pointerdown", handlePointerDown, true);
      pointerListenerAttached = true;
    });

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("blur", handleDismiss);

    onCleanup(() => {
      cancelAnimationFrame(raf);
      if (pointerListenerAttached) {
        window.removeEventListener("pointerdown", handlePointerDown, true);
      }
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("blur", handleDismiss);
    });
  });

  return (
    <Show when={props.open}>
      <Portal>
        <div
          ref={menuRef}
          role="menu"
          class="glass-context-menu glass-float min-w-[208px] max-w-[272px] rounded-xl p-1.5 select-none"
          style={{
            position: "fixed",
            left: `${pos().left}px`,
            top: `${pos().top}px`,
            "z-index": 70,
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <Show when={props.header}>
            {(hdr) => (
              <>
                <div class="mb-1 flex items-center gap-1.5 px-2 py-1 text-[10.5px] text-[var(--text-muted)]">
                  <Show when={hdr().badge}>
                    <span
                      class="shrink-0 font-mono font-semibold"
                      style={{ color: hdr().badgeColor ?? "var(--accent)" }}
                    >
                      {hdr().badge}
                    </span>
                  </Show>
                  <span class="truncate">{hdr().title}</span>
                </div>
                <div class="glass-context-sep !mt-0.5" />
              </>
            )}
          </Show>

          <For each={props.items}>
            {(entry) =>
              entry.kind === "separator" ? (
                <div class="glass-context-sep" />
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  disabled={entry.disabled}
                  class={`glass-context-item ${
                    entry.danger
                      ? "glass-context-item-danger"
                      : entry.accent
                      ? "font-medium"
                      : ""
                  }`}
                  onClick={() => {
                    if (entry.disabled) return;
                    props.onClose();
                    entry.onSelect();
                  }}
                >
                  <Show when={entry.icon}>
                    <span class="shrink-0 flex items-center">{entry.icon}</span>
                  </Show>
                  <span class="truncate flex-1">{entry.label}</span>
                  <Show when={entry.badge}>
                    <span
                      class="shrink-0 rounded-full px-1.5 py-[0.5px] font-mono text-[10px] font-semibold"
                      style={{
                        background: entry.badgeBg ?? "var(--accent-soft)",
                        color: entry.badgeColor ?? "var(--accent)",
                      }}
                    >
                      {entry.badge}
                    </span>
                  </Show>
                  <Show when={entry.shortcut}>
                    <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)] opacity-75">
                      {entry.shortcut}
                    </span>
                  </Show>
                </button>
              )
            }
          </For>
        </div>
      </Portal>
    </Show>
  );
}

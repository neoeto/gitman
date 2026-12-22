import { createEffect, createMemo, createSignal, For, type JSX, on, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Check, ChevronRight, Search, X } from "lucide-solid";
import { t } from "@/stores/appStore";

export type ContextMenuEntry =
  | { kind: "separator" }
  | {
      kind: "item";
      label: string;
      icon?: JSX.Element;
      swatchColor?: string;
      checked?: boolean;
      badge?: string;
      badgeColor?: string;
      badgeBg?: string;
      shortcut?: string;
      accent?: boolean;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | {
      kind: "submenu";
      label: string;
      icon?: JSX.Element;
      disabled?: boolean;
      searchable?: boolean;
      searchPlaceholder?: string;
      emptyText?: string;
      items: ContextMenuEntry[];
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
  let subMenuRef: HTMLDivElement | undefined;
  let subSearchInputRef: HTMLInputElement | undefined;
  const [pos, setPos] = createSignal<{ left: number; top: number }>({ left: 0, top: 0 });
  const [subSearch, setSubSearch] = createSignal("");
  const [openSub, setOpenSub] = createSignal<{
    idx: number;
    items: ContextMenuEntry[];
    searchable?: boolean;
    searchPlaceholder?: string;
    emptyText?: string;
    left: number;
    top: number;
  } | null>(null);

  const openSubmenuAt = (
    idx: number,
    entry: Extract<ContextMenuEntry, { kind: "submenu" }>,
    triggerEl: HTMLElement
  ) => {
    const items = entry.items;
    const isSameSub = openSub()?.idx === idx;
    if (!isSameSub) {
      setSubSearch("");
    }
    const rect = triggerEl.getBoundingClientRect();
    const pad = 8;
    const estW = entry.searchable ? 248 : 216;
    const estH = Math.min(360, items.length * 30 + (entry.searchable ? 52 : 16));
    const fitsRight = rect.right + 4 + estW <= window.innerWidth - pad;
    const left = fitsRight
      ? rect.right + 4
      : Math.max(pad, rect.left - estW - 4);
    const top = Math.max(pad, Math.min(rect.top - 4, window.innerHeight - estH - pad));
    setOpenSub({
      idx,
      items,
      searchable: entry.searchable,
      searchPlaceholder: entry.searchPlaceholder,
      emptyText: entry.emptyText,
      left,
      top,
    });

    requestAnimationFrame(() => {
      if (subMenuRef) {
        const subRect = subMenuRef.getBoundingClientRect();
        let nextLeft = rect.right + 4;
        if (nextLeft + subRect.width > window.innerWidth - pad) {
          nextLeft = Math.max(pad, rect.left - subRect.width - 4);
        }
        let nextTop = rect.top - 4;
        if (nextTop + subRect.height > window.innerHeight - pad) {
          nextTop = Math.max(pad, window.innerHeight - subRect.height - pad);
        }
        setOpenSub((cur) =>
          cur && cur.idx === idx ? { ...cur, left: nextLeft, top: nextTop } : cur
        );
      }
      if (entry.searchable && !isSameSub) {
        subSearchInputRef?.focus();
      }
    });
  };

  const cleanSeparators = (list: ContextMenuEntry[]): ContextMenuEntry[] => {
    const cleaned: ContextMenuEntry[] = [];
    for (const entry of list) {
      if (entry.kind === "separator") {
        if (cleaned.length === 0 || cleaned[cleaned.length - 1].kind === "separator") {
          continue;
        }
      }
      cleaned.push(entry);
    }
    while (cleaned.length > 0 && cleaned[cleaned.length - 1].kind === "separator") {
      cleaned.pop();
    }
    return cleaned;
  };

  const subScrollItems = createMemo<ContextMenuEntry[]>(() => {
    const sub = openSub();
    if (!sub) return [];
    const q = sub.searchable ? subSearch().trim().toLowerCase() : "";
    if (!q) return cleanSeparators(sub.items);
    const filtered = sub.items.filter((entry) => {
      if (entry.kind === "separator") return true;
      if (entry.kind === "submenu") return false;
      return entry.label.toLowerCase().includes(q);
    });
    return cleanSeparators(filtered);
  });

  const hasSubMatches = createMemo(() =>
    subScrollItems().some((entry) => entry.kind === "item")
  );

  const renderSubItem = (entry: Extract<ContextMenuEntry, { kind: "item" }>) => (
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
      <Show when={entry.swatchColor}>
        <span
          class="repo-group-dot shrink-0"
          style={{ background: entry.swatchColor }}
        />
      </Show>
      <Show when={!entry.swatchColor && entry.icon}>
        <span class="shrink-0 flex items-center">{entry.icon}</span>
      </Show>
      <span class="truncate flex-1">{entry.label}</span>
      <Show when={entry.checked}>
        <Check size={12} class="shrink-0" style={{ color: "var(--accent)" }} />
      </Show>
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
    </button>
  );

  createEffect(
    on(
      () => props.open,
      (isOpen) => {
        setOpenSub(null);
        setSubSearch("");
        if (!isOpen) return;

        let pointerListenerAttached = false;
        const handlePointerDown = (e: PointerEvent) => {
          const target = e.target as Node;
          if (menuRef && menuRef.contains(target)) return;
          if (subMenuRef && subMenuRef.contains(target)) return;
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
      }
    )
  );

  createEffect(() => {
    if (!props.open) return;
    const targetX = props.x;
    const targetY = props.y;
    setPos({ left: targetX, top: targetY });

    const raf = requestAnimationFrame(() => {
      if (!menuRef) return;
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
    });

    onCleanup(() => cancelAnimationFrame(raf));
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
            {(entry, idx) => {
              if (entry.kind === "separator") {
                return <div class="glass-context-sep" />;
              }
              if (entry.kind === "submenu") {
                const isSubOpen = () => openSub()?.idx === idx();
                return (
                  <button
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={isSubOpen()}
                    disabled={entry.disabled}
                    class={`glass-context-item ${isSubOpen() ? "!bg-[var(--glass-pill-hover)]" : ""}`}
                    onMouseEnter={(e) => {
                      if (entry.disabled) return;
                      openSubmenuAt(idx(), entry, e.currentTarget);
                    }}
                    onClick={(e) => {
                      if (entry.disabled) return;
                      e.stopPropagation();
                      openSubmenuAt(idx(), entry, e.currentTarget);
                    }}
                  >
                    <Show when={entry.icon}>
                      <span class="shrink-0 flex items-center">{entry.icon}</span>
                    </Show>
                    <span class="truncate flex-1">{entry.label}</span>
                    <ChevronRight size={12} class="shrink-0 opacity-60" />
                  </button>
                );
              }
              return (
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
                  onMouseEnter={() => {
                    if (openSub()) {
                      setOpenSub(null);
                      setSubSearch("");
                    }
                  }}
                  onClick={() => {
                    if (entry.disabled) return;
                    props.onClose();
                    entry.onSelect();
                  }}
                >
                  <Show when={entry.swatchColor}>
                    <span
                      class="repo-group-dot shrink-0"
                      style={{ background: entry.swatchColor }}
                    />
                  </Show>
                  <Show when={!entry.swatchColor && entry.icon}>
                    <span class="shrink-0 flex items-center">{entry.icon}</span>
                  </Show>
                  <span class="truncate flex-1">{entry.label}</span>
                  <Show when={entry.checked}>
                    <Check size={12} class="shrink-0" style={{ color: "var(--accent)" }} />
                  </Show>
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
              );
            }}
          </For>
        </div>

        <Show when={openSub()}>
          {(sub) => (
            <div
              ref={subMenuRef}
              role="menu"
              class={`glass-context-menu glass-float flex flex-col max-w-[280px] rounded-xl select-none ${
                sub().searchable ? "min-w-[232px]" : "min-w-[186px]"
              }`}
              style={{
                position: "fixed",
                left: `${sub().left}px`,
                top: `${sub().top}px`,
                "z-index": 72,
              }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <Show when={sub().searchable}>
                <div
                  class="shrink-0 border-b p-1.5"
                  style={{ "border-color": "var(--divider)" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div class="relative flex items-center">
                    <Search
                      size={12}
                      class="pointer-events-none absolute left-2 opacity-55"
                    />
                    <input
                      ref={subSearchInputRef}
                      class={`glass-input w-full !py-1 !pl-6 text-[11.5px] ${
                        subSearch() ? "!pr-6" : "!pr-2"
                      }`}
                      placeholder={sub().searchPlaceholder ?? t("contextSearchPlaceholder")}
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck={false}
                      autocorrect="off"
                      value={subSearch()}
                      onInput={(e) => setSubSearch(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape" && subSearch()) {
                          e.preventDefault();
                          e.stopPropagation();
                          setSubSearch("");
                        } else if (e.key === "Enter") {
                          const firstMatch = subScrollItems().find(
                            (item): item is Extract<ContextMenuEntry, { kind: "item" }> =>
                              item.kind === "item" && !item.disabled
                          );
                          if (firstMatch) {
                            e.preventDefault();
                            props.onClose();
                            firstMatch.onSelect();
                          }
                        }
                      }}
                    />
                    <Show when={subSearch()}>
                      <button
                        type="button"
                        class="absolute right-1.5 rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                        onClick={() => {
                          setSubSearch("");
                          subSearchInputRef?.focus();
                        }}
                      >
                        <X size={11} />
                      </button>
                    </Show>
                  </div>
                </div>
              </Show>

              <Show when={hasSubMatches() || (sub().searchable && subSearch().trim().length > 0)}>
                <div class="max-h-[300px] overflow-y-auto p-1.5">
                  <Show
                    when={hasSubMatches()}
                    fallback={
                      <div class="px-2 py-3 text-center text-[11px] text-[var(--text-muted)]">
                        {sub().emptyText ?? t("contextNoMatches")}
                      </div>
                    }
                  >
                    <For each={subScrollItems()}>
                      {(entry) => {
                        if (entry.kind === "separator") {
                          return <div class="glass-context-sep" />;
                        }
                        if (entry.kind === "submenu") return null;
                        return renderSubItem(entry);
                      }}
                    </For>
                  </Show>
                </div>
              </Show>
            </div>
          )}
        </Show>
      </Portal>
    </Show>
  );
}

import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  on,
  onCleanup,
  Show,
} from "solid-js";
import { Portal } from "solid-js/web";
import { Check, ChevronDown, Search, X } from "lucide-solid";
import { t } from "@/stores/appStore";

function HighlightOptionLabel(props: {
  text: string;
  query: string;
  onSelectedBg?: boolean;
}) {
  const segments = createMemo(() => {
    const text = props.text;
    const q = props.query.trim();
    if (!q) return [{ text, match: false }];
    const lowerText = text.toLowerCase();
    const lowerQ = q.toLowerCase();
    const parts: { text: string; match: boolean }[] = [];
    let idx = 0;
    while (idx < text.length) {
      const found = lowerText.indexOf(lowerQ, idx);
      if (found === -1) {
        parts.push({ text: text.slice(idx), match: false });
        break;
      }
      if (found > idx) {
        parts.push({ text: text.slice(idx, found), match: false });
      }
      parts.push({ text: text.slice(found, found + q.length), match: true });
      idx = found + q.length;
    }
    return parts;
  });

  return (
    <For each={segments()}>
      {(part) =>
        part.match ? (
          <mark
            class="rounded-[3px] px-[1px] font-semibold"
            style={{
              background: props.onSelectedBg
                ? "var(--warning-soft)"
                : "var(--accent-soft)",
              color: props.onSelectedBg ? "inherit" : "var(--accent)",
            }}
          >
            {part.text}
          </mark>
        ) : (
          <>{part.text}</>
        )
      }
    </For>
  );
}

export interface GlassSelectOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
  disabled?: boolean;
  color?: string;
}

export interface GlassSelectProps<T extends string = string> {
  value: T;
  options: GlassSelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  class?: string;
  style?: JSX.CSSProperties;
  size?: "xs" | "sm" | "md";
  align?: "left" | "right";
  minMenuWidth?: number;
  title?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
}

export function GlassSelect<T extends string = string>(props: GlassSelectProps<T>) {
  const [open, setOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [activeIndex, setActiveIndex] = createSignal(-1);
  const [menuPos, setMenuPos] = createSignal<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
    flipUp: boolean;
  }>({ top: 0, left: 0, width: 140, maxHeight: 264, flipUp: false });

  let triggerRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;
  let searchInputRef: HTMLInputElement | undefined;

  const selectedOption = createMemo(() =>
    props.options.find((o) => o.value === props.value)
  );

  const filteredOptions = createMemo(() => {
    if (!props.searchable) return props.options;
    const q = searchQuery().trim().toLowerCase();
    if (!q) return props.options;
    return props.options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q) ||
        (o.hint ? o.hint.toLowerCase().includes(q) : false)
    );
  });

  const scrollActiveIntoView = () => {
    requestAnimationFrame(() => {
      const activeEl = menuRef?.querySelector<HTMLElement>('[data-active="true"]');
      activeEl?.scrollIntoView({ block: "nearest" });
    });
  };

  const computePosition = (measuredWidth?: number, measuredHeight?: number) => {
    if (!triggerRef) return;
    const rect = triggerRef.getBoundingClientRect();
    const minW = props.minMenuWidth ?? 0;
    const width = Math.max(rect.width, minW);
    const maxCap = props.searchable ? 304 : 264;
    const searchChrome = props.searchable ? 42 : 0;
    const estHeight =
      measuredHeight ?? Math.min(maxCap, props.options.length * 32 + 12 + searchChrome);
    const spaceBelow = window.innerHeight - rect.bottom - 13;
    const spaceAbove = rect.top - 13;
    const flipUp = spaceBelow < estHeight && spaceAbove > spaceBelow;

    const effectiveW = measuredWidth ?? width;
    let left = props.align === "right" ? rect.right - effectiveW : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - effectiveW - 8));

    if (flipUp) {
      const bottom = Math.max(8, window.innerHeight - rect.top + 5);
      const maxHeight = Math.max(120, Math.min(maxCap, spaceAbove));
      setMenuPos({ bottom, left, width, maxHeight, flipUp: true });
    } else {
      const top = rect.bottom + 5;
      const maxHeight = Math.max(120, Math.min(maxCap, spaceBelow));
      setMenuPos({ top, left, width, maxHeight, flipUp: false });
    }
  };

  const openMenu = () => {
    if (props.disabled) return;
    setSearchQuery("");
    computePosition();
    const curIdx = props.options.findIndex((o) => o.value === props.value && !o.disabled);
    setActiveIndex(curIdx >= 0 ? curIdx : props.options.findIndex((o) => !o.disabled));
    setOpen(true);
    requestAnimationFrame(() => {
      if (menuRef && triggerRef) {
        computePosition(menuRef.offsetWidth, menuRef.offsetHeight);
      }
      if (props.searchable) {
        searchInputRef?.focus();
      }
    });
  };

  const closeMenu = () => {
    setOpen(false);
    setSearchQuery("");
  };

  const selectOption = (opt: GlassSelectOption<T>) => {
    if (opt.disabled) return;
    props.onChange(opt.value);
    closeMenu();
    triggerRef?.focus();
  };

  createEffect(
    on(
      () => [open(), searchQuery()] as const,
      ([isOpen, q]) => {
        if (!isOpen) return;
        const opts = filteredOptions();
        if (!q.trim()) {
          const curIdx = opts.findIndex((o) => o.value === props.value && !o.disabled);
          setActiveIndex(curIdx >= 0 ? curIdx : opts.findIndex((o) => !o.disabled));
        } else {
          setActiveIndex(opts.findIndex((o) => !o.disabled));
        }
      }
    )
  );

  createEffect(() => {
    if (!open()) return;
    let rafId = 0;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        (menuRef && target && menuRef.contains(target)) ||
        (triggerRef && target && triggerRef.contains(target))
      ) {
        return;
      }
      closeMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (props.searchable && searchQuery().length > 0) {
          setSearchQuery("");
          searchInputRef?.focus();
          return;
        }
        closeMenu();
        triggerRef?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const opts = filteredOptions();
        if (opts.length === 0) return;
        let next = activeIndex();
        for (let i = 0; i < opts.length; i++) {
          next = (next + 1) % opts.length;
          if (!opts[next].disabled) break;
        }
        setActiveIndex(next);
        scrollActiveIntoView();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const opts = filteredOptions();
        if (opts.length === 0) return;
        let next = activeIndex();
        for (let i = 0; i < opts.length; i++) {
          next = (next - 1 + opts.length) % opts.length;
          if (!opts[next].disabled) break;
        }
        setActiveIndex(next);
        scrollActiveIntoView();
      } else if (e.key === "Enter" || (e.key === " " && e.target !== searchInputRef)) {
        if (e.isComposing) return;
        const opts = filteredOptions();
        const idx = activeIndex();
        if (idx >= 0 && idx < opts.length) {
          e.preventDefault();
          selectOption(opts[idx]);
        }
      }
    };
    const onScrollOrResize = (e: Event) => {
      if (menuRef && e.target instanceof Node && menuRef.contains(e.target)) return;
      closeMenu();
    };

    rafId = requestAnimationFrame(() => {
      window.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("keydown", onKeyDown, true);
      window.addEventListener("resize", onScrollOrResize);
      window.addEventListener("scroll", onScrollOrResize, true);
    });

    onCleanup(() => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    });
  });

  const sizeClass = () => {
    switch (props.size) {
      case "xs":
        return "py-0.5 pl-2 pr-1.5 text-[11.5px] gap-1";
      case "sm":
        return "py-1 pl-2.5 pr-2 text-[12px] gap-1.5";
      default:
        return "py-1.5 pl-2.5 pr-2 text-[12.5px] gap-2";
    }
  };

  const renderOptions = () => (
    <Show
      when={filteredOptions().length > 0}
      fallback={
        <div class="px-2 py-3 text-center text-[11.5px] text-[var(--text-muted)]">
          {props.emptyText ?? t("contextNoMatches")}
        </div>
      }
    >
      <For each={filteredOptions()}>
        {(opt, idx) => {
          const isSelected = () => opt.value === props.value;
          const isActive = () => idx() === activeIndex();
          return (
            <button
              type="button"
              role="option"
              aria-selected={isSelected()}
              data-active={isActive() ? "true" : undefined}
              disabled={opt.disabled}
              class={`glass-select-option ${isSelected() ? "selected" : ""} ${
                isActive() ? "active" : ""
              }`}
              onMouseEnter={() => setActiveIndex(idx())}
              onClick={() => selectOption(opt)}
            >
              <span
                class="truncate flex-1 text-left"
                style={{ color: opt.color ?? undefined }}
              >
                <Show when={props.searchable && searchQuery().trim().length > 0} fallback={opt.label}>
                  <HighlightOptionLabel
                    text={opt.label}
                    query={searchQuery()}
                    onSelectedBg={isSelected()}
                  />
                </Show>
              </span>
              <Show when={opt.hint}>
                <span class="shrink-0 text-[10.5px] text-[var(--text-muted)]">
                  {opt.hint}
                </span>
              </Show>
              <Show when={isSelected()}>
                <Check
                  size={12.5}
                  class="shrink-0"
                  style={{ color: opt.color ?? "var(--accent)" }}
                />
              </Show>
            </button>
          );
        }}
      </For>
    </Show>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open()}
        aria-haspopup="listbox"
        disabled={props.disabled}
        title={props.title}
        class={`glass-select-trigger ${sizeClass()} ${open() ? "open" : ""} ${props.class ?? ""}`}
        style={props.style}
        onClick={() => (open() ? closeMenu() : openMenu())}
        onKeyDown={(e) => {
          if (!open() && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            openMenu();
          }
        }}
      >
        <span
          class={`truncate flex-1 text-left ${
            selectedOption() ? "" : "text-[var(--text-muted)]"
          }`}
        >
          {selectedOption()?.label ?? props.placeholder ?? ""}
        </span>
        <ChevronDown
          size={props.size === "xs" ? 11.5 : 13}
          class={`glass-select-chevron shrink-0 opacity-60 ${open() ? "open" : ""}`}
        />
      </button>

      <Show when={open()}>
        <Portal>
          <div
            ref={menuRef}
            role="listbox"
            class={`glass-float glass-refract-rim glass-select-menu rounded-xl ${
              props.searchable ? "flex flex-col overflow-hidden" : "p-1"
            } ${menuPos().flipUp ? "flip-up" : ""}`}
            style={{
              position: "fixed",
              "z-index": 80,
              top: menuPos().top !== undefined ? `${menuPos().top}px` : undefined,
              bottom: menuPos().bottom !== undefined ? `${menuPos().bottom}px` : undefined,
              left: `${menuPos().left}px`,
              "min-width": `${menuPos().width}px`,
              "max-width": `min(${Math.max(menuPos().width, 360)}px, calc(100vw - 16px))`,
              "max-height": `${menuPos().maxHeight}px`,
              "overflow-y": props.searchable ? undefined : "auto",
            }}
          >
            <Show
              when={props.searchable}
              fallback={renderOptions()}
            >
              <div
                class="shrink-0 border-b p-1.5"
                style={{ "border-color": "var(--divider)" }}
                onClick={(e) => e.stopPropagation()}
              >
                <div class="relative flex items-center">
                  <Search
                    size={12}
                    class="pointer-events-none absolute left-2 text-[var(--text-muted)]"
                  />
                  <input
                    ref={searchInputRef}
                    class={`glass-input w-full !py-1 !pl-6.5 text-[11.5px] ${
                      searchQuery() ? "!pr-6" : "!pr-2"
                    }`}
                    placeholder={props.searchPlaceholder ?? t("contextSearchPlaceholder")}
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck={false}
                    autocorrect="off"
                    value={searchQuery()}
                    onInput={(e) => setSearchQuery(e.currentTarget.value)}
                  />
                  <Show when={searchQuery().length > 0}>
                    <button
                      type="button"
                      class="absolute right-1.5 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      title={t("clearSearch")}
                      onClick={() => {
                        setSearchQuery("");
                        searchInputRef?.focus();
                      }}
                    >
                      <X size={11} />
                    </button>
                  </Show>
                </div>
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto p-1">
                {renderOptions()}
              </div>
            </Show>
          </div>
        </Portal>
      </Show>
    </>
  );
}

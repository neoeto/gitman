import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  onCleanup,
  Show,
} from "solid-js";
import { Portal } from "solid-js/web";
import { Check, ChevronDown } from "lucide-solid";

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
}

export function GlassSelect<T extends string = string>(props: GlassSelectProps<T>) {
  const [open, setOpen] = createSignal(false);
  const [activeIndex, setActiveIndex] = createSignal(-1);
  const [menuPos, setMenuPos] = createSignal<{
    top: number;
    left: number;
    width: number;
    flipUp: boolean;
  }>({ top: 0, left: 0, width: 140, flipUp: false });

  let triggerRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;

  const selectedOption = createMemo(() =>
    props.options.find((o) => o.value === props.value)
  );

  const computePosition = () => {
    if (!triggerRef) return;
    const rect = triggerRef.getBoundingClientRect();
    const minW = props.minMenuWidth ?? 0;
    const width = Math.max(rect.width, minW);
    const estHeight = Math.min(268, props.options.length * 32 + 12);
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < estHeight + 10 && rect.top > estHeight + 10;

    let left = props.align === "right" ? rect.right - width : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    const top = flipUp ? Math.max(8, rect.top - estHeight - 5) : rect.bottom + 5;

    setMenuPos({ top, left, width, flipUp });
  };

  const openMenu = () => {
    if (props.disabled) return;
    computePosition();
    const curIdx = props.options.findIndex((o) => o.value === props.value && !o.disabled);
    setActiveIndex(curIdx >= 0 ? curIdx : props.options.findIndex((o) => !o.disabled));
    setOpen(true);
    requestAnimationFrame(() => {
      if (!menuRef || !triggerRef) return;
      const rect = triggerRef.getBoundingClientRect();
      const actualH = menuRef.offsetHeight;
      const actualW = menuRef.offsetWidth;
      const spaceBelow = window.innerHeight - rect.bottom;
      const flipUp = spaceBelow < actualH + 10 && rect.top > actualH + 10;
      let left = props.align === "right" ? rect.right - actualW : rect.left;
      left = Math.max(8, Math.min(left, window.innerWidth - actualW - 8));
      const top = flipUp
        ? Math.max(8, rect.top - actualH - 5)
        : Math.min(window.innerHeight - actualH - 8, rect.bottom + 5);
      setMenuPos({ top, left, width: Math.max(rect.width, props.minMenuWidth ?? 0), flipUp });
    });
  };

  const closeMenu = () => {
    setOpen(false);
  };

  const selectOption = (opt: GlassSelectOption<T>) => {
    if (opt.disabled) return;
    props.onChange(opt.value);
    closeMenu();
    triggerRef?.focus();
  };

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
        closeMenu();
        triggerRef?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const opts = props.options;
        if (opts.length === 0) return;
        let next = activeIndex();
        for (let i = 0; i < opts.length; i++) {
          next = (next + 1) % opts.length;
          if (!opts[next].disabled) break;
        }
        setActiveIndex(next);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const opts = props.options;
        if (opts.length === 0) return;
        let next = activeIndex();
        for (let i = 0; i < opts.length; i++) {
          next = (next - 1 + opts.length) % opts.length;
          if (!opts[next].disabled) break;
        }
        setActiveIndex(next);
      } else if (e.key === "Enter" || e.key === " ") {
        const idx = activeIndex();
        if (idx >= 0 && idx < props.options.length) {
          e.preventDefault();
          selectOption(props.options[idx]);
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
            class={`glass-float glass-refract-rim glass-select-menu rounded-xl p-1 ${
              menuPos().flipUp ? "flip-up" : ""
            }`}
            style={{
              position: "fixed",
              "z-index": 80,
              top: `${menuPos().top}px`,
              left: `${menuPos().left}px`,
              "min-width": `${menuPos().width}px`,
              "max-width": "min(360px, calc(100vw - 16px))",
              "max-height": "264px",
              "overflow-y": "auto",
            }}
          >
            <For each={props.options}>
              {(opt, idx) => {
                const isSelected = () => opt.value === props.value;
                const isActive = () => idx() === activeIndex();
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected()}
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
                      {opt.label}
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
          </div>
        </Portal>
      </Show>
    </>
  );
}

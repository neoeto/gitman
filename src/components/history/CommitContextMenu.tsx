import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import {
  Copy,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  Layers,
  Pencil,
  RotateCcw,
  Undo2,
} from "lucide-solid";
import type { GraphRow } from "@/lib/types";
import { t } from "@/stores/appStore";

export interface CommitContextMenuState {
  row: GraphRow;
  x: number;
  y: number;
}

interface CommitContextMenuProps {
  menu: CommitContextMenuState | null;
  hasCompareBase: boolean;
  compareBaseOid: string | null;
  onClose: () => void;
  onEditMessage: (row: GraphRow) => void;
  onCopyHash: (row: GraphRow) => void;
  onCopyMessage: (row: GraphRow) => void;
  onCompareStart: (row: GraphRow) => void;
  onCompareWithBase: (row: GraphRow) => void;
  onCreateBranch: (row: GraphRow) => void;
  onCherryPick: (row: GraphRow) => void;
  onRevert: (row: GraphRow) => void;
  onInteractiveRebase: (row: GraphRow) => void;
  onReset: (row: GraphRow) => void;
}

export function CommitContextMenu(props: CommitContextMenuProps) {
  let menuRef: HTMLDivElement | undefined;
  const [pos, setPos] = createSignal<{ left: number; top: number }>({ left: 0, top: 0 });

  createEffect(() => {
    const m = props.menu;
    if (!m) return;

    // Initial position before measuring actual menu dimensions
    setPos({ left: m.x, top: m.y });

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
        let left = m.x;
        let top = m.y;

        if (left + rect.width > window.innerWidth - pad) {
          left = Math.max(pad, window.innerWidth - rect.width - pad);
        }
        if (top + rect.height > window.innerHeight - pad) {
          top = Math.max(pad, m.y - rect.height);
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

  const runAction = (fn: (row: GraphRow) => void) => {
    const m = props.menu;
    if (!m) return;
    props.onClose();
    fn(m.row);
  };

  return (
    <Show when={props.menu}>
      {(m) => (
        <Portal>
          <div
            ref={menuRef}
            role="menu"
            class="glass-context-menu glass-float min-w-[208px] max-w-[260px] rounded-xl p-1.5 select-none"
            style={{
              position: "fixed",
              left: `${pos().left}px`,
              top: `${pos().top}px`,
              "z-index": 70,
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {/* Header hint: short hash + truncated summary */}
            <div class="mb-1 flex items-center gap-1.5 px-2 py-1 text-[10.5px] text-[var(--text-muted)]">
              <span class="shrink-0 font-mono font-semibold text-[var(--accent)]">
                {m().row.shortOid}
              </span>
              <span class="truncate">{m().row.summary}</span>
            </div>

            <div class="glass-context-sep !mt-0.5" />

            {/* Primary action: Edit Commit Message */}
            <button
              type="button"
              role="menuitem"
              class="glass-context-item font-medium"
              onClick={() => runAction(props.onEditMessage)}
            >
              <Pencil size={13} style={{ color: "var(--accent)" }} />
              <span class="truncate">{t("editCommitMessage")}</span>
            </button>

            <div class="glass-context-sep" />

            <button
              type="button"
              role="menuitem"
              class="glass-context-item"
              onClick={() => runAction(props.onCopyHash)}
            >
              <Copy size={13} class="opacity-75" />
              <span class="truncate">{t("copyHash")}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              class="glass-context-item"
              onClick={() => runAction(props.onCopyMessage)}
            >
              <FileText size={13} class="opacity-75" />
              <span class="truncate">{t("copyCommitMessage")}</span>
            </button>

            <div class="glass-context-sep" />

            <Show when={props.hasCompareBase && props.compareBaseOid !== m().row.oid}>
              <button
                type="button"
                role="menuitem"
                class="glass-context-item"
                onClick={() => runAction(props.onCompareWithBase)}
              >
                <GitCompareArrows size={13} style={{ color: "var(--purple)" }} />
                <span class="truncate">{t("compareWithSelectedBase")}</span>
              </button>
            </Show>

            <button
              type="button"
              role="menuitem"
              class="glass-context-item"
              onClick={() => runAction(props.onCompareStart)}
            >
              <GitCompareArrows size={13} class="opacity-75" />
              <span class="truncate">{t("compareWith")}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              class="glass-context-item"
              onClick={() => runAction(props.onCreateBranch)}
            >
              <GitBranch size={13} class="opacity-75" />
              <span class="truncate">{t("createBranch")}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              class="glass-context-item"
              onClick={() => runAction(props.onCherryPick)}
            >
              <GitCommitHorizontal size={13} class="opacity-75" />
              <span class="truncate">{t("cherryPick")}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              class="glass-context-item"
              onClick={() => runAction(props.onRevert)}
            >
              <Undo2 size={13} class="opacity-75" />
              <span class="truncate">{t("revert")}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              class="glass-context-item"
              onClick={() => runAction(props.onInteractiveRebase)}
            >
              <Layers size={13} class="opacity-75" />
              <span class="truncate">{t("interactiveRebase")}</span>
            </button>

            <div class="glass-context-sep" />

            <button
              type="button"
              role="menuitem"
              class="glass-context-item glass-context-item-danger"
              onClick={() => runAction(props.onReset)}
            >
              <RotateCcw size={13} />
              <span class="truncate">{t("reset")}</span>
            </button>
          </div>
        </Portal>
      )}
    </Show>
  );
}

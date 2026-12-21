import { ArrowDown, ArrowUp, CloudDownload, RefreshCw } from "lucide-solid";
import type { ContextMenuEntry } from "@/components/common/ContextMenu";
import {
  busyTask,
  fetchActiveRepo,
  pullActiveRepo,
  pushActiveRepo,
  refreshAllActiveRepo,
  repoStatus,
  t,
} from "@/stores/appStore";

const isMac =
  typeof navigator !== "undefined" &&
  /mac/i.test(navigator.platform || navigator.userAgent);

export const SYNC_SHORTCUTS = {
  fetch: isMac ? "⌘⇧F" : "Ctrl+Shift+F",
  pull: isMac ? "⌘⇧L" : "Ctrl+Shift+L",
  push: isMac ? "⌘⇧P" : "Ctrl+Shift+P",
  refresh: isMac ? "⌘R" : "Ctrl+R",
} as const;

export interface BuildRepoSyncItemsOptions {
  /** Whether the target repo is the currently active repo (controls ahead/behind badges). */
  isActiveRepo?: boolean;
  /** Optional hook executed before the action (e.g. switch tab / open repo first). */
  beforeAction?: () => Promise<void>;
  /** Whether to show keyboard shortcut hints on the right side. Default true. */
  showShortcuts?: boolean;
  /** Whether to show remote sync items (Pull / Fetch / Push). Default true. */
  showRemoteActions?: boolean;
}

export function buildRepoSyncMenuItems(
  options: BuildRepoSyncItemsOptions = {}
): ContextMenuEntry[] {
  const {
    isActiveRepo = true,
    beforeAction,
    showShortcuts = true,
    showRemoteActions = true,
  } = options;
  const st = isActiveRepo ? repoStatus() : null;
  const behind = st?.behind ?? 0;
  const ahead = st?.ahead ?? 0;
  const busy = !!busyTask();

  const runAction = (fn: () => Promise<void>) => {
    void (async () => {
      if (beforeAction) {
        await beforeAction();
      }
      await fn();
    })();
  };

  const items: ContextMenuEntry[] = [];

  if (showRemoteActions) {
    items.push(
      {
        kind: "item",
        label: t("pull"),
        icon: (
          <ArrowDown
            size={13}
            style={behind > 0 ? { color: "var(--accent)" } : undefined}
            class={behind > 0 ? undefined : "opacity-80"}
          />
        ),
        badge: behind > 0 ? `↓${behind}` : undefined,
        badgeColor: "var(--accent)",
        badgeBg: "var(--accent-soft)",
        shortcut: showShortcuts ? SYNC_SHORTCUTS.pull : undefined,
        accent: behind > 0,
        disabled: busy,
        onSelect: () => runAction(() => pullActiveRepo()),
      },
      {
        kind: "item",
        label: t("fetch"),
        icon: <CloudDownload size={13} class="opacity-80" />,
        shortcut: showShortcuts ? SYNC_SHORTCUTS.fetch : undefined,
        disabled: busy,
        onSelect: () => runAction(() => fetchActiveRepo()),
      },
      {
        kind: "item",
        label: t("push"),
        icon: (
          <ArrowUp
            size={13}
            style={ahead > 0 ? { color: "var(--success)" } : undefined}
            class={ahead > 0 ? undefined : "opacity-80"}
          />
        ),
        badge: ahead > 0 ? `↑${ahead}` : undefined,
        badgeColor: "var(--success)",
        badgeBg: "var(--success-soft)",
        shortcut: showShortcuts ? SYNC_SHORTCUTS.push : undefined,
        disabled: busy,
        onSelect: () => runAction(() => pushActiveRepo()),
      }
    );
  }

  items.push({
    kind: "item",
    label: t("refresh"),
    icon: <RefreshCw size={13} class="opacity-80" />,
    shortcut: showShortcuts ? SYNC_SHORTCUTS.refresh : undefined,
    onSelect: () => runAction(() => refreshAllActiveRepo()),
  });

  return items;
}

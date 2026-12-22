import { createStore } from "solid-js/store";

export interface LayoutState {
  sidebarWidth: number;
  sidebarReposHeight: number | null;
  changesLeftWidth: number;
  filesLeftWidth: number;
  changesComposerHeight: number;
  changesViewMode: "flat" | "tree";
  historyDetailRatio: number;
  historyMetaWidth: number;
  historyCommitInfoHeight: number | null;
  conflictFileListWidth: number;
  conflictBaseDrawerRatio: number;
  conflictPaneWeights: [number, number, number];
  diffSplitRatio: number;
  consoleHeight: number;
  terminalHeight: number;
  favoritesCollapsed: boolean;
  ungroupedCollapsed: boolean;
}

export const LAYOUT_LIMITS = {
  sidebarWidth: { min: 180, max: 520 },
  sidebarReposHeight: { min: 120, max: 640 },
  changesLeftWidth: { min: 220, max: 640 },
  filesLeftWidth: { min: 220, max: 620 },
  changesComposerHeight: { min: 148, max: 520 },
  historyDetailRatio: { min: 0.2, max: 0.75 },
  historyMetaWidth: { min: 220, max: 640 },
  historyCommitInfoHeight: { min: 72, max: 480 },
  conflictFileListWidth: { min: 160, max: 440 },
  conflictBaseDrawerRatio: { min: 0.12, max: 0.65 },
  diffSplitRatio: { min: 0.2, max: 0.8 },
  consoleHeight: { min: 130, max: 460 },
  terminalHeight: { min: 140, max: 640 },
} as const;

export const DEFAULT_LAYOUT: LayoutState = {
  sidebarWidth: 260,
  sidebarReposHeight: null,
  changesLeftWidth: 320,
  filesLeftWidth: 300,
  changesComposerHeight: 196,
  changesViewMode: "tree",
  historyDetailRatio: 0.42,
  historyMetaWidth: 330,
  historyCommitInfoHeight: null,
  conflictFileListWidth: 220,
  conflictBaseDrawerRatio: 0.24,
  conflictPaneWeights: [1, 1.15, 1],
  diffSplitRatio: 0.5,
  consoleHeight: 210,
  terminalHeight: 260,
  favoritesCollapsed: false,
  ungroupedCollapsed: false,
};

const STORAGE_KEY = "gitman:layout:v1";

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const hi = Math.max(min, max);
  return Math.max(min, Math.min(hi, value));
}

function sanitizePaneWeights(raw: unknown): [number, number, number] {
  if (
    Array.isArray(raw) &&
    raw.length === 3 &&
    raw.every((v) => typeof v === "number" && Number.isFinite(v) && v > 0.05)
  ) {
    const [a, b, c] = raw as [number, number, number];
    const total = a + b + c;
    if (total > 0 && a / total >= 0.1 && b / total >= 0.1 && c / total >= 0.1) {
      return [a, b, c];
    }
  }
  return [...DEFAULT_LAYOUT.conflictPaneWeights] as [number, number, number];
}

function sanitizeLayout(raw: unknown): LayoutState {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_LAYOUT,
      conflictPaneWeights: [...DEFAULT_LAYOUT.conflictPaneWeights] as [number, number, number],
    };
  }
  const obj = raw as Record<string, unknown>;
  const numOr = (
    key: keyof typeof LAYOUT_LIMITS,
    fallback: number
  ): number => {
    const val = obj[key];
    if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
    const lim = LAYOUT_LIMITS[key];
    return clampNumber(val, lim.min, lim.max);
  };

  const commitInfoRaw = obj.historyCommitInfoHeight;
  const historyCommitInfoHeight =
    typeof commitInfoRaw === "number" && Number.isFinite(commitInfoRaw)
      ? clampNumber(
          commitInfoRaw,
          LAYOUT_LIMITS.historyCommitInfoHeight.min,
          LAYOUT_LIMITS.historyCommitInfoHeight.max
        )
      : null;

  const sidebarReposRaw = obj.sidebarReposHeight;
  const sidebarReposHeight =
    typeof sidebarReposRaw === "number" && Number.isFinite(sidebarReposRaw)
      ? clampNumber(
          sidebarReposRaw,
          LAYOUT_LIMITS.sidebarReposHeight.min,
          LAYOUT_LIMITS.sidebarReposHeight.max
        )
      : null;

  const changesViewMode: "flat" | "tree" =
    obj.changesViewMode === "flat" || obj.changesViewMode === "tree"
      ? obj.changesViewMode
      : DEFAULT_LAYOUT.changesViewMode;

  return {
    sidebarWidth: numOr("sidebarWidth", DEFAULT_LAYOUT.sidebarWidth),
    sidebarReposHeight,
    changesLeftWidth: numOr("changesLeftWidth", DEFAULT_LAYOUT.changesLeftWidth),
    filesLeftWidth: numOr("filesLeftWidth", DEFAULT_LAYOUT.filesLeftWidth),
    changesComposerHeight: numOr(
      "changesComposerHeight",
      DEFAULT_LAYOUT.changesComposerHeight
    ),
    changesViewMode,
    historyDetailRatio: numOr(
      "historyDetailRatio",
      DEFAULT_LAYOUT.historyDetailRatio
    ),
    historyMetaWidth: numOr("historyMetaWidth", DEFAULT_LAYOUT.historyMetaWidth),
    historyCommitInfoHeight,
    conflictFileListWidth: numOr(
      "conflictFileListWidth",
      DEFAULT_LAYOUT.conflictFileListWidth
    ),
    conflictBaseDrawerRatio: numOr(
      "conflictBaseDrawerRatio",
      DEFAULT_LAYOUT.conflictBaseDrawerRatio
    ),
    conflictPaneWeights: sanitizePaneWeights(obj.conflictPaneWeights),
    diffSplitRatio: numOr("diffSplitRatio", DEFAULT_LAYOUT.diffSplitRatio),
    consoleHeight: numOr("consoleHeight", DEFAULT_LAYOUT.consoleHeight),
    terminalHeight: numOr("terminalHeight", DEFAULT_LAYOUT.terminalHeight),
    favoritesCollapsed:
      typeof obj.favoritesCollapsed === "boolean"
        ? obj.favoritesCollapsed
        : DEFAULT_LAYOUT.favoritesCollapsed,
    ungroupedCollapsed:
      typeof obj.ungroupedCollapsed === "boolean"
        ? obj.ungroupedCollapsed
        : DEFAULT_LAYOUT.ungroupedCollapsed,
  };
}

function loadInitialLayout(): LayoutState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return sanitizeLayout(null);
    return sanitizeLayout(JSON.parse(raw));
  } catch {
    return sanitizeLayout(null);
  }
}

export const [layout, setLayout] = createStore<LayoutState>(loadInitialLayout());

export function persistLayout() {
  try {
    const snapshot: LayoutState = {
      sidebarWidth: layout.sidebarWidth,
      sidebarReposHeight: layout.sidebarReposHeight,
      changesLeftWidth: layout.changesLeftWidth,
      filesLeftWidth: layout.filesLeftWidth,
      changesComposerHeight: layout.changesComposerHeight,
      changesViewMode: layout.changesViewMode,
      historyDetailRatio: layout.historyDetailRatio,
      historyMetaWidth: layout.historyMetaWidth,
      historyCommitInfoHeight: layout.historyCommitInfoHeight,
      conflictFileListWidth: layout.conflictFileListWidth,
      conflictBaseDrawerRatio: layout.conflictBaseDrawerRatio,
      conflictPaneWeights: [...layout.conflictPaneWeights] as [number, number, number],
      diffSplitRatio: layout.diffSplitRatio,
      consoleHeight: layout.consoleHeight,
      terminalHeight: layout.terminalHeight,
      favoritesCollapsed: layout.favoritesCollapsed,
      ungroupedCollapsed: layout.ungroupedCollapsed,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function updateLayout<K extends keyof LayoutState>(
  key: K,
  value: LayoutState[K],
  persist = false
) {
  setLayout(key, value);
  if (persist) persistLayout();
}

export function resetLayoutKey<K extends keyof LayoutState>(key: K) {
  const def = DEFAULT_LAYOUT[key];
  const next = Array.isArray(def) ? ([...def] as LayoutState[K]) : def;
  setLayout(key, next);
  persistLayout();
}

export function resetAllLayout() {
  setLayout({
    ...DEFAULT_LAYOUT,
    conflictPaneWeights: [...DEFAULT_LAYOUT.conflictPaneWeights] as [number, number, number],
  });
  persistLayout();
}

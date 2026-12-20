import type { RepoEntry, RepoGroupColor, RepoSortMode, RepoSummary } from "@/lib/types";

export interface GroupColorOption {
  id: RepoGroupColor;
  hex: string;
}

export const GROUP_COLOR_OPTIONS: GroupColorOption[] = [
  { id: "sky", hex: "#0ea5e9" },
  { id: "emerald", hex: "#10b981" },
  { id: "violet", hex: "#8b5cf6" },
  { id: "amber", hex: "#f59e0b" },
  { id: "rose", hex: "#f43f5e" },
  { id: "slate", hex: "#64748b" },
];

const COLOR_MAP: Record<RepoGroupColor, string> = {
  sky: "#0ea5e9",
  emerald: "#10b981",
  violet: "#8b5cf6",
  amber: "#f59e0b",
  rose: "#f43f5e",
  slate: "#64748b",
};

export function resolveGroupColor(color?: RepoGroupColor | null): string | undefined {
  if (!color) return undefined;
  return COLOR_MAP[color];
}

export function statusPriorityScore(summary?: RepoSummary): number {
  if (!summary) return 0;
  if (!summary.exists || !summary.validRepo) return 400;
  if (summary.conflictCount > 0) return 300 + Math.min(summary.conflictCount, 99);
  if (summary.dirtyCount > 0) return 200 + Math.min(summary.dirtyCount, 99);
  if (summary.ahead > 0 || summary.behind > 0) {
    return 100 + Math.min(summary.ahead + summary.behind, 99);
  }
  return 0;
}

export function sortRepos(
  list: RepoEntry[],
  mode: RepoSortMode,
  summaries: Record<string, RepoSummary>
): RepoEntry[] {
  if (mode === "manual") return list;
  const copy = [...list];
  const cmpName = (a: RepoEntry, b: RepoEntry) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) ||
    a.path.localeCompare(b.path);

  if (mode === "nameAsc") {
    copy.sort(cmpName);
  } else if (mode === "nameDesc") {
    copy.sort((a, b) => -cmpName(a, b));
  } else if (mode === "recent") {
    copy.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0) || cmpName(a, b));
  } else if (mode === "status") {
    copy.sort((a, b) => {
      const sa = statusPriorityScore(summaries[a.path]);
      const sb = statusPriorityScore(summaries[b.path]);
      if (sb !== sa) return sb - sa;
      return (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0) || cmpName(a, b);
    });
  }
  return copy;
}

/**
 * For repositories sharing the same display name, returns a map from repo.path
 * to its immediate parent folder name so the UI can disambiguate them subtly.
 */
export function buildDuplicateParentMap(list: RepoEntry[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const r of list) {
    const key = r.name.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const result = new Map<string, string>();
  for (const r of list) {
    if ((counts.get(r.name.toLowerCase()) ?? 0) > 1) {
      const parts = r.path.split(/[\\/]/).filter(Boolean);
      if (parts.length >= 2) {
        result.set(r.path, parts[parts.length - 2]);
      }
    }
  }
  return result;
}

import {
  Copy,
  FileDown,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  GitMerge,
  Layers,
  Pencil,
  RotateCcw,
  SkipForward,
  Tag,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Undo2,
} from "lucide-solid";
import type { GraphRow } from "@/lib/types";
import { t } from "@/stores/appStore";
import { ContextMenu, type ContextMenuEntry } from "@/components/common/ContextMenu";

export interface CommitContextMenuState {
  row: GraphRow;
  /** Non-empty (>1) when right-clicking a row that is part of a multi-selection (oldest-first) */
  selectedRows: GraphRow[];
  x: number;
  y: number;
}

interface CommitContextMenuProps {
  menu: CommitContextMenuState | null;
  hasCompareBase: boolean;
  compareBaseOid: string | null;
  onClose: () => void;
  onEditMessage: (row: GraphRow) => void;
  onCreateTag: (row: GraphRow) => void;
  onCopyHash: (row: GraphRow) => void;
  onCopyMessage: (row: GraphRow) => void;
  onCompareStart: (row: GraphRow) => void;
  onCompareWithBase: (row: GraphRow) => void;
  onCreateBranch: (row: GraphRow) => void;
  onCherryPick: (row: GraphRow) => void;
  onRevert: (row: GraphRow) => void;
  onInteractiveRebase: (row: GraphRow) => void;
  onReset: (row: GraphRow) => void;
  onExportPatch: (rows: GraphRow[]) => void;
  onDropCommits: (rows: GraphRow[]) => void;
  onSquashCommits: (rows: GraphRow[]) => void;
  onBatchCherryPick: (rows: GraphRow[]) => void;
  onCompareTwo: (base: GraphRow, target: GraphRow) => void;
  onCopySelectedHashes: (rows: GraphRow[]) => void;
  bisectActive: boolean;
  onBisectMark: (row: GraphRow, action: "good" | "bad" | "skip") => void;
}

export function CommitContextMenu(props: CommitContextMenuProps) {
  const isMulti = () => (props.menu?.selectedRows.length ?? 0) >= 2;

  const buildItems = (): ContextMenuEntry[] => {
    const m = props.menu;
    if (!m) return [];

    if (m.selectedRows.length >= 2) {
      const rows = m.selectedRows;
      const count = String(rows.length);
      const items: ContextMenuEntry[] = [
        {
          kind: "item",
          label: `${t("squashCommits")} (${count})`,
          icon: <GitMerge size={13} style={{ color: "var(--purple)" }} />,
          accent: true,
          onSelect: () => props.onSquashCommits(rows),
        },
      ];
      if (rows.length === 2) {
        items.push({
          kind: "item",
          label: t("compareCommits"),
          icon: <GitCompareArrows size={13} style={{ color: "var(--accent)" }} />,
          onSelect: () => props.onCompareTwo(rows[0], rows[1]),
        });
      }
      items.push(
        {
          kind: "item",
          label: t("batchCherryPick").replace("{count}", count),
          icon: <GitCommitHorizontal size={13} class="opacity-75" />,
          onSelect: () => props.onBatchCherryPick(rows),
        },
        {
          kind: "item",
          label: `${t("exportPatch")} (${count})`,
          icon: <FileDown size={13} class="opacity-75" />,
          onSelect: () => props.onExportPatch(rows),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: t("copySelectedHashes"),
          icon: <Copy size={13} class="opacity-75" />,
          onSelect: () => props.onCopySelectedHashes(rows),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: `${t("dropCommits")} (${count})`,
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => props.onDropCommits(rows),
        }
      );
      return items;
    }

    const row = m.row;
    const items: ContextMenuEntry[] = [
      {
        kind: "item",
        label: t("editCommitMessage"),
        icon: <Pencil size={13} style={{ color: "var(--accent)" }} />,
        accent: true,
        onSelect: () => props.onEditMessage(row),
      },
      { kind: "separator" },
      {
        kind: "item",
        label: t("copyHash"),
        icon: <Copy size={13} class="opacity-75" />,
        onSelect: () => props.onCopyHash(row),
      },
      {
        kind: "item",
        label: t("copyCommitMessage"),
        icon: <FileText size={13} class="opacity-75" />,
        onSelect: () => props.onCopyMessage(row),
      },
      { kind: "separator" },
    ];

    if (props.hasCompareBase && props.compareBaseOid !== row.oid) {
      items.push({
        kind: "item",
        label: t("compareWithSelectedBase"),
        icon: <GitCompareArrows size={13} style={{ color: "var(--purple)" }} />,
        onSelect: () => props.onCompareWithBase(row),
      });
    }

    items.push(
      {
        kind: "item",
        label: t("compareWith"),
        icon: <GitCompareArrows size={13} class="opacity-75" />,
        onSelect: () => props.onCompareStart(row),
      },
      {
        kind: "item",
        label: t("createBranch"),
        icon: <GitBranch size={13} class="opacity-75" />,
        onSelect: () => props.onCreateBranch(row),
      },
      {
        kind: "item",
        label: t("createTagAtCommit"),
        icon: <Tag size={13} style={{ color: "var(--warning)" }} />,
        onSelect: () => props.onCreateTag(row),
      },
      {
        kind: "item",
        label: t("exportPatch"),
        icon: <FileDown size={13} class="opacity-75" />,
        onSelect: () => props.onExportPatch([row]),
      },
      { kind: "separator" },
      {
        kind: "item",
        label: t("cherryPick"),
        icon: <GitCommitHorizontal size={13} class="opacity-75" />,
        onSelect: () => props.onCherryPick(row),
      },
      {
        kind: "item",
        label: t("revert"),
        icon: <Undo2 size={13} class="opacity-75" />,
        onSelect: () => props.onRevert(row),
      },
      {
        kind: "item",
        label: t("interactiveRebase"),
        icon: <Layers size={13} class="opacity-75" />,
        onSelect: () => props.onInteractiveRebase(row),
      },
      { kind: "separator" },
      {
        kind: "item",
        label: t("bisectMarkBad"),
        icon: <ThumbsDown size={13} style={{ color: "var(--danger)" }} />,
        onSelect: () => props.onBisectMark(row, "bad"),
      },
      {
        kind: "item",
        label: t("bisectMarkGood"),
        icon: <ThumbsUp size={13} style={{ color: "var(--success)" }} />,
        onSelect: () => props.onBisectMark(row, "good"),
      }
    );

    if (props.bisectActive) {
      items.push({
        kind: "item",
        label: t("bisectMarkSkip"),
        icon: <SkipForward size={13} style={{ color: "var(--warning)" }} />,
        onSelect: () => props.onBisectMark(row, "skip"),
      });
    }

    items.push(
      { kind: "separator" },
      {
        kind: "item",
        label: t("dropCommit"),
        icon: <Trash2 size={13} />,
        danger: true,
        onSelect: () => props.onDropCommits([row]),
      },
      {
        kind: "item",
        label: t("reset"),
        icon: <RotateCcw size={13} />,
        danger: true,
        onSelect: () => props.onReset(row),
      }
    );

    return items;
  };

  return (
    <ContextMenu
      open={props.menu !== null}
      x={props.menu?.x ?? 0}
      y={props.menu?.y ?? 0}
      header={
        props.menu
          ? isMulti()
            ? {
                badge: `${props.menu.selectedRows.length}x`,
                badgeColor: "var(--purple)",
                title: t("selectedCommitsCount").replace(
                  "{count}",
                  String(props.menu.selectedRows.length)
                ),
              }
            : { badge: props.menu.row.shortOid, title: props.menu.row.summary }
          : undefined
      }
      items={buildItems()}
      onClose={props.onClose}
    />
  );
}

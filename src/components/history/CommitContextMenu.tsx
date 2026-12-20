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
import { ContextMenu, type ContextMenuEntry } from "@/components/common/ContextMenu";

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
  const buildItems = (): ContextMenuEntry[] => {
    const m = props.menu;
    if (!m) return [];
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
          ? { badge: props.menu.row.shortOid, title: props.menu.row.summary }
          : undefined
      }
      items={buildItems()}
      onClose={props.onClose}
    />
  );
}

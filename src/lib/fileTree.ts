import type { StatusEntry } from "@/lib/types";

export interface FileTreeFolder {
  kind: "folder";
  key: string;
  name: string;
  children: FileTreeNode[];
  entries: StatusEntry[];
}

export interface FileTreeFile {
  kind: "file";
  key: string;
  name: string;
  entry: StatusEntry;
}

export type FileTreeNode = FileTreeFolder | FileTreeFile;

interface MutableFolder {
  name: string;
  key: string;
  folders: Map<string, MutableFolder>;
  files: FileTreeFile[];
}

/**
 * Builds a sorted, single-child-compacted directory tree from flat StatusEntry items
 * (matching VS Code / JetBrains compact folder behavior).
 */
export function buildStatusFileTree(entries: StatusEntry[]): FileTreeNode[] {
  const root: MutableFolder = {
    name: "",
    key: "",
    folders: new Map(),
    files: [],
  };

  for (const entry of entries) {
    const normalized = entry.path.replace(/\\/g, "/");
    const parts = normalized.split("/").filter(Boolean);
    if (parts.length <= 1) {
      root.files.push({
        kind: "file",
        key: entry.path,
        name: parts[0] ?? entry.path,
        entry,
      });
      continue;
    }

    let cur = root;
    let accPath = "";
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      accPath = accPath ? `${accPath}/${seg}` : seg;
      let next = cur.folders.get(seg);
      if (!next) {
        next = { name: seg, key: accPath, folders: new Map(), files: [] };
        cur.folders.set(seg, next);
      }
      cur = next;
    }

    cur.files.push({
      kind: "file",
      key: entry.path,
      name: parts[parts.length - 1],
      entry,
    });
  }

  const finalizeFolder = (folder: MutableFolder): FileTreeFolder => {
    // Compact single-child folder chains (no direct files & exactly one subfolder)
    let cur = folder;
    let displayName = cur.name;
    while (cur.files.length === 0 && cur.folders.size === 1) {
      const onlyChild = cur.folders.values().next().value!;
      displayName = `${displayName}/${onlyChild.name}`;
      cur = onlyChild;
    }

    const subFolders = Array.from(cur.folders.values())
      .map(finalizeFolder)
      .sort((a, b) => a.name.localeCompare(b.name));

    const sortedFiles = [...cur.files].sort((a, b) => a.name.localeCompare(b.name));

    const children: FileTreeNode[] = [...subFolders, ...sortedFiles];
    const allEntries: StatusEntry[] = [];
    for (const sf of subFolders) {
      allEntries.push(...sf.entries);
    }
    for (const f of sortedFiles) {
      allEntries.push(f.entry);
    }

    return {
      kind: "folder",
      key: cur.key,
      name: displayName,
      children,
      entries: allEntries,
    };
  };

  const topFolders = Array.from(root.folders.values())
    .map(finalizeFolder)
    .sort((a, b) => a.name.localeCompare(b.name));
  const topFiles = [...root.files].sort((a, b) => a.name.localeCompare(b.name));

  return [...topFolders, ...topFiles];
}

export function collectFolderKeys(nodes: FileTreeNode[]): string[] {
  const keys: string[] = [];
  const walk = (list: FileTreeNode[]) => {
    for (const n of list) {
      if (n.kind === "folder") {
        keys.push(n.key);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return keys;
}

export interface GenericTreeFolder<T> {
  kind: "folder";
  key: string;
  name: string;
  children: GenericTreeNode<T>[];
  fileCount: number;
}

export interface GenericTreeFile<T> {
  kind: "file";
  key: string;
  name: string;
  item: T;
}

export type GenericTreeNode<T> = GenericTreeFolder<T> | GenericTreeFile<T>;

export function buildPathTree<T extends { path: string }>(
  items: T[],
  compactFolders = true
): GenericTreeNode<T>[] {
  interface MutableNode {
    name: string;
    key: string;
    folders: Map<string, MutableNode>;
    files: GenericTreeFile<T>[];
  }

  const root: MutableNode = {
    name: "",
    key: "",
    folders: new Map(),
    files: [],
  };

  for (const item of items) {
    const normalized = item.path.replace(/\\/g, "/");
    const parts = normalized.split("/").filter(Boolean);
    if (parts.length <= 1) {
      root.files.push({
        kind: "file",
        key: item.path,
        name: parts[0] ?? item.path,
        item,
      });
      continue;
    }

    let cur = root;
    let accPath = "";
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      accPath = accPath ? `${accPath}/${seg}` : seg;
      let next = cur.folders.get(seg);
      if (!next) {
        next = { name: seg, key: accPath, folders: new Map(), files: [] };
        cur.folders.set(seg, next);
      }
      cur = next;
    }

    cur.files.push({
      kind: "file",
      key: item.path,
      name: parts[parts.length - 1],
      item,
    });
  }

  const finalizeFolder = (folder: MutableNode): GenericTreeFolder<T> => {
    let cur = folder;
    let displayName = cur.name;
    if (compactFolders) {
      while (cur.files.length === 0 && cur.folders.size === 1) {
        const onlyChild = cur.folders.values().next().value!;
        displayName = `${displayName}/${onlyChild.name}`;
        cur = onlyChild;
      }
    }

    const subFolders = Array.from(cur.folders.values())
      .map(finalizeFolder)
      .sort((a, b) => a.name.localeCompare(b.name));
    const sortedFiles = [...cur.files].sort((a, b) => a.name.localeCompare(b.name));
    const fileCount =
      sortedFiles.length + subFolders.reduce((acc, sf) => acc + sf.fileCount, 0);

    return {
      kind: "folder",
      key: cur.key,
      name: displayName,
      children: [...subFolders, ...sortedFiles],
      fileCount,
    };
  };

  const topFolders = Array.from(root.folders.values())
    .map(finalizeFolder)
    .sort((a, b) => a.name.localeCompare(b.name));
  const topFiles = [...root.files].sort((a, b) => a.name.localeCompare(b.name));
  return [...topFolders, ...topFiles];
}

export function collectGenericFolderKeys<T>(nodes: GenericTreeNode<T>[]): string[] {
  const keys: string[] = [];
  const walk = (list: GenericTreeNode<T>[]) => {
    for (const n of list) {
      if (n.kind === "folder") {
        keys.push(n.key);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return keys;
}

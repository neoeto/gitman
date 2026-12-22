import { invertedEffects } from "@codemirror/commands";
import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type ChangeSpec,
  type EditorState,
  type Extension,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import type {
  LineRange,
  MergeRegion,
  MergeRegionKind,
  RegionStatus,
} from "@/lib/merge3";
import { createAdaptiveSyntaxHighlighting } from "@/lib/syntaxHighlight";
import {
  computeBlockWordDiff,
  mergeInlineDiffRanges,
  type InlineDiffRange,
} from "@/lib/wordDiff";
import { t } from "@/stores/appStore";

export { createAdaptiveSyntaxHighlighting };

export interface LiveRegion {
  id: number;
  kind: MergeRegionKind;
  status: RegionStatus;
  baseRange: LineRange;
  oursRange: LineRange;
  theirsRange: LineRange;
  /** 0-based inclusive start line, exclusive end line in the CURRENT document */
  startLine: number;
  endLine: number;
  baseLines: string[];
  oursLines: string[];
  theirsLines: string[];
}

export const replaceRegionsEffect = StateEffect.define<LiveRegion[]>();
export const setActiveRegionEffect = StateEffect.define<number | null>();
export const setWordDiffEffect = StateEffect.define<boolean>();

export function buildInitialLiveRegions(
  regions: MergeRegion[],
  side: "ours" | "center" | "theirs"
): LiveRegion[] {
  return regions.map((r) => {
    const range =
      side === "ours"
        ? r.oursRange
        : side === "theirs"
        ? r.theirsRange
        : r.centerRange;
    return {
      id: r.id,
      kind: r.kind,
      status: r.initialStatus,
      baseRange: { ...r.baseRange },
      oursRange: { ...r.oursRange },
      theirsRange: { ...r.theirsRange },
      startLine: range.start,
      endLine: range.end,
      baseLines: r.baseLines,
      oursLines: r.oursLines,
      theirsLines: r.theirsLines,
    };
  });
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function remapRegionsAfterTextEdit(
  regions: LiveRegion[],
  oldDoc: Text,
  newDoc: Text,
  changes: { iterChangedRanges: (f: (fromA: number, toA: number, fromB: number, toB: number) => void) => void }
): LiveRegion[] {
  // Collect changed line intervals in old/new doc
  const edits: { oldStartLine: number; oldEndLine: number; lineDelta: number }[] = [];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    const oldStart = oldDoc.lineAt(fromA).number - 1;
    const oldEnd = oldDoc.lineAt(toA).number; // exclusive
    const newStart = newDoc.lineAt(fromB).number - 1;
    const newEnd = newDoc.lineAt(toB).number;
    const lineDelta = (newEnd - newStart) - (oldEnd - oldStart);
    edits.push({ oldStartLine: oldStart, oldEndLine: oldEnd, lineDelta });
  });

  if (edits.length === 0) return regions;

  return regions.map((r) => {
    let start = r.startLine;
    let end = r.endLine;
    let touched = false;

    for (const e of edits) {
      if (e.oldEndLine <= start) {
        start += e.lineDelta;
        end += e.lineDelta;
      } else if (e.oldStartLine >= end && !(e.oldStartLine === start && start === end)) {
        // Edit is strictly after this region
        continue;
      } else {
        // Edit overlaps this region
        end = Math.max(start, end + e.lineDelta);
        if (r.kind !== "equal") {
          touched = true;
        }
      }
    }

    start = Math.max(0, start);
    end = Math.max(start, end);

    let nextStatus: RegionStatus = r.status;
    if (touched && r.kind !== "equal") {
      const currentLines =
        newDoc.length === 0 && start === 0
          ? []
          : getLinesFromDoc(newDoc, start, end);
      // If an unresolved/manual region was edited back to the exact untouched Base
      // lines (e.g. accidental keystroke + Backspace), keep it marked unresolved so
      // it cannot slip past the Resolve Guard. Choosing Base explicitly still works
      // via the "Accept Base" action (`resolved-base`).
      if (
        (r.status === "unresolved" || r.status === "manual") &&
        arraysEqual(currentLines, r.baseLines)
      ) {
        nextStatus = "unresolved";
      } else {
        nextStatus = "manual";
      }
    }

    if (
      start === r.startLine &&
      end === r.endLine &&
      nextStatus === r.status
    ) {
      return r;
    }
    return { ...r, startLine: start, endLine: end, status: nextStatus };
  });
}

export function createMergeRegionsField(initial: LiveRegion[]) {
  return StateField.define<LiveRegion[]>({
    create: () => initial,
    update(value, tr) {
      for (const e of tr.effects) {
        if (e.is(replaceRegionsEffect)) {
          return e.value;
        }
      }
      if (tr.docChanged) {
        return remapRegionsAfterTextEdit(
          value,
          tr.startState.doc,
          tr.newDoc,
          tr.changes
        );
      }
      return value;
    },
  });
}

export const activeRegionField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setActiveRegionEffect)) {
        return e.value;
      }
    }
    return value;
  },
});

export const wordDiffField = StateField.define<boolean>({
  create: () => true,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setWordDiffEffect)) {
        return e.value;
      }
    }
    return value;
  },
});

export function createMergeHistoryInverter(
  regionsField: StateField<LiveRegion[]>
): Extension {
  return invertedEffects.of((tr) => {
    const out: StateEffect<unknown>[] = [];
    const hasReplace = tr.effects.some((e) => e.is(replaceRegionsEffect));
    if (hasReplace || tr.docChanged) {
      const prev = tr.startState.field(regionsField, false);
      const next = tr.state.field(regionsField, false);
      if (prev && prev !== next) {
        out.push(replaceRegionsEffect.of(prev));
      }
    }
    return out;
  });
}

/**
 * Computes a CodeMirror change spec that replaces 0-based line range [startLine, endLine)
 * cleanly (including empty insertions and full deletions without stray blank lines).
 */
export function buildLineRangeChange(
  doc: Text,
  startLine: number,
  endLine: number,
  newLines: string[]
): ChangeSpec | null {
  const totalLines = doc.lines;
  const oldLen = Math.max(0, endLine - startLine);
  const newLen = newLines.length;
  const isDocEmpty = totalLines === 1 && doc.length === 0;

  if (oldLen === 0 && newLen === 0) {
    return null;
  }

  if (oldLen > 0 && newLen > 0) {
    const safeStart = Math.max(1, Math.min(totalLines, startLine + 1));
    const safeEnd = Math.max(safeStart, Math.min(totalLines, endLine));
    return {
      from: doc.line(safeStart).from,
      to: doc.line(safeEnd).to,
      insert: newLines.join("\n"),
    };
  }

  if (oldLen === 0 && newLen > 0) {
    if (isDocEmpty) {
      return { from: 0, to: 0, insert: newLines.join("\n") };
    }
    if (startLine < totalLines) {
      const pos = doc.line(Math.max(1, startLine + 1)).from;
      return { from: pos, to: pos, insert: newLines.join("\n") + "\n" };
    }
    return { from: doc.length, to: doc.length, insert: "\n" + newLines.join("\n") };
  }

  // oldLen > 0 && newLen === 0
  if (startLine <= 0 && endLine >= totalLines) {
    return { from: 0, to: doc.length, insert: "" };
  }
  if (endLine < totalLines) {
    const from = doc.line(Math.max(1, startLine + 1)).from;
    const to = doc.line(Math.min(totalLines, endLine + 1)).from;
    return { from, to, insert: "" };
  }
  // Deleting tail lines at EOF
  const from = doc.line(Math.max(1, startLine)).to;
  return { from, to: doc.length, insert: "" };
}

export function getLinesFromDoc(
  doc: Text,
  startLine: number,
  endLine: number
): string[] {
  if (endLine <= startLine) return [];
  const out: string[] = [];
  const total = doc.lines;
  for (let i = startLine; i < endLine; i++) {
    const ln = i + 1;
    if (ln >= 1 && ln <= total) {
      out.push(doc.line(ln).text);
    }
  }
  return out;
}

class EmptyRegionBarWidget extends WidgetType {
  constructor(
    readonly colorVar: string,
    readonly isActive: boolean,
    readonly label?: string
  ) {
    super();
  }
  eq(other: EmptyRegionBarWidget): boolean {
    return (
      other.colorVar === this.colorVar &&
      other.isActive === this.isActive &&
      other.label === this.label
    );
  }
  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-merge-empty-bar";
    wrap.style.borderTop = `${this.isActive ? 3 : 2}px solid ${this.colorVar}`;
    wrap.style.opacity = this.isActive ? "1" : "0.75";
    wrap.style.height = this.label ? "16px" : "2px";
    wrap.style.display = "flex";
    wrap.style.alignItems = "center";
    wrap.style.paddingLeft = "8px";
    wrap.style.fontSize = "10px";
    wrap.style.fontFamily = "inherit";
    wrap.style.color = this.colorVar;
    wrap.style.pointerEvents = "none";
    if (this.label) {
      wrap.textContent = this.label;
    }
    return wrap;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function getRegionVisual(
  region: LiveRegion,
  side: "ours" | "center" | "theirs"
): { bg: string; bgActive: string; border: string; intraline: string; label?: string } | null {
  if (region.kind === "equal") return null;

  if (side === "ours") {
    if (region.kind === "theirs-only") return null;
    if (region.kind === "conflict") {
      if (region.status === "unresolved") {
        return {
          bg: "var(--conflict-bg)",
          bgActive: "var(--conflict-bg-active)",
          border: "var(--conflict-border)",
          intraline: "var(--intraline-conflict)",
        };
      }
      if (region.status === "resolved-ours" || region.status === "resolved-both-ot" || region.status === "resolved-both-to") {
        return {
          bg: "var(--resolved-bg)",
          bgActive: "var(--resolved-bg)",
          border: "var(--resolved-border)",
          intraline: "var(--intraline-ours)",
        };
      }
      return {
        bg: "var(--ignored-bg)",
        bgActive: "var(--ignored-bg)",
        border: "var(--ignored-solid)",
        intraline: "var(--intraline-ours)",
      };
    }
    return {
      bg: region.status === "ignored" ? "var(--ignored-bg)" : "var(--ours-bg)",
      bgActive: region.status === "ignored" ? "var(--ignored-bg)" : "var(--ours-bg-active)",
      border: region.status === "ignored" ? "var(--ignored-solid)" : "var(--ours-border)",
      intraline: "var(--intraline-ours)",
    };
  }

  if (side === "theirs") {
    if (region.kind === "ours-only") return null;
    if (region.kind === "conflict") {
      if (region.status === "unresolved") {
        return {
          bg: "var(--conflict-bg)",
          bgActive: "var(--conflict-bg-active)",
          border: "var(--conflict-border)",
          intraline: "var(--intraline-conflict)",
        };
      }
      if (region.status === "resolved-theirs" || region.status === "resolved-both-ot" || region.status === "resolved-both-to") {
        return {
          bg: "var(--resolved-bg)",
          bgActive: "var(--resolved-bg)",
          border: "var(--resolved-border)",
          intraline: "var(--intraline-theirs)",
        };
      }
      return {
        bg: "var(--ignored-bg)",
        bgActive: "var(--ignored-bg)",
        border: "var(--ignored-solid)",
        intraline: "var(--intraline-theirs)",
      };
    }
    return {
      bg: region.status === "ignored" ? "var(--ignored-bg)" : "var(--theirs-bg)",
      bgActive: region.status === "ignored" ? "var(--ignored-bg)" : "var(--theirs-bg-active)",
      border: region.status === "ignored" ? "var(--ignored-solid)" : "var(--theirs-border)",
      intraline: "var(--intraline-theirs)",
    };
  }

  // Center (Result) pane
  if (region.status === "unresolved") {
    if (region.kind === "conflict") {
      return {
        bg: "var(--conflict-bg)",
        bgActive: "var(--conflict-bg-active)",
        border: "var(--conflict-border)",
        intraline: "var(--intraline-conflict)",
        label: t("conflictLabel"),
      };
    }
    if (region.kind === "ours-only") {
      return {
        bg: "var(--ours-bg)",
        bgActive: "var(--ours-bg-active)",
        border: "var(--ours-border)",
        intraline: "var(--intraline-ours)",
      };
    }
    return {
      bg: "var(--theirs-bg)",
      bgActive: "var(--theirs-bg-active)",
      border: "var(--theirs-border)",
      intraline: "var(--intraline-theirs)",
    };
  }
  if (region.status === "resolved-ours") {
    return {
      bg: region.kind === "conflict" ? "var(--resolved-bg)" : "var(--ours-bg)",
      bgActive: region.kind === "conflict" ? "var(--resolved-bg)" : "var(--ours-bg-active)",
      border: region.kind === "conflict" ? "var(--resolved-border)" : "var(--ours-border)",
      intraline: "var(--intraline-ours)",
    };
  }
  if (region.status === "resolved-theirs") {
    return {
      bg: region.kind === "conflict" ? "var(--resolved-bg)" : "var(--theirs-bg)",
      bgActive: region.kind === "conflict" ? "var(--resolved-bg)" : "var(--theirs-bg-active)",
      border: region.kind === "conflict" ? "var(--resolved-border)" : "var(--theirs-border)",
      intraline: "var(--intraline-theirs)",
    };
  }
  if (
    region.status === "resolved-both-ot" ||
    region.status === "resolved-both-to" ||
    region.status === "resolved-both-same" ||
    region.status === "resolved-base"
  ) {
    return {
      bg: "var(--resolved-bg)",
      bgActive: "var(--resolved-bg)",
      border: "var(--resolved-border)",
      intraline: "var(--intraline-resolved)",
    };
  }
  if (region.status === "manual") {
    return {
      bg: "var(--manual-bg)",
      bgActive: "var(--manual-bg)",
      border: "var(--manual-border)",
      intraline: "var(--intraline-manual)",
    };
  }
  return {
    bg: "var(--ignored-bg)",
    bgActive: "var(--ignored-bg)",
    border: "var(--ignored-solid)",
    intraline: "var(--intraline-ours)",
  };
}

function addIntraLineMarks(
  items: { from: number; to: number; deco: Decoration }[],
  doc: Text,
  region: LiveRegion,
  side: "ours" | "center" | "theirs",
  bgColor: string
) {
  let srcLines: string[];
  let lineDiffs: Array<InlineDiffRange[] | undefined>;

  if (side === "center") {
    srcLines = getLinesFromDoc(doc, region.startLine, region.endLine);
    if (srcLines.length === 0) return;

    if (region.status === "unresolved") {
      // Unresolved center shows Base (or working state); highlight tokens that ours/theirs modify
      if (region.kind === "ours-only") {
        lineDiffs = computeBlockWordDiff(region.oursLines, srcLines);
      } else if (region.kind === "theirs-only") {
        lineDiffs = computeBlockWordDiff(region.theirsLines, srcLines);
      } else {
        const vsOurs =
          region.oursLines.length > 0
            ? computeBlockWordDiff(region.oursLines, srcLines)
            : [];
        const vsTheirs =
          region.theirsLines.length > 0
            ? computeBlockWordDiff(region.theirsLines, srcLines)
            : [];
        lineDiffs = srcLines.map((_, idx) => {
          const merged = mergeInlineDiffRanges(vsOurs[idx], vsTheirs[idx]);
          return merged.length > 0 ? merged : undefined;
        });
      }
    } else if (region.baseLines.length > 0) {
      // Resolved or manually edited center: highlight words changed relative to Base
      lineDiffs = computeBlockWordDiff(region.baseLines, srcLines);
    } else if (region.status === "resolved-ours" && region.theirsLines.length > 0) {
      lineDiffs = computeBlockWordDiff(region.theirsLines, srcLines);
    } else if (region.status === "resolved-theirs" && region.oursLines.length > 0) {
      lineDiffs = computeBlockWordDiff(region.oursLines, srcLines);
    } else {
      return;
    }
  } else {
    srcLines = side === "ours" ? region.oursLines : region.theirsLines;
    const cmpLines =
      region.baseLines.length > 0
        ? region.baseLines
        : side === "ours"
        ? region.theirsLines
        : region.oursLines;
    if (srcLines.length === 0 || cmpLines.length === 0) return;
    lineDiffs = computeBlockWordDiff(cmpLines, srcLines);
  }

  const deco = Decoration.mark({
    attributes: { style: `background: ${bgColor}; border-radius: 3px;` },
  });

  for (let li = 0; li < srcLines.length; li++) {
    const ranges = lineDiffs[li];
    if (!ranges || ranges.length === 0) continue;
    const docLineNo = region.startLine + li + 1;
    if (docLineNo < 1 || docLineNo > doc.lines) continue;
    const lineObj = doc.line(docLineNo);
    for (const r of ranges) {
      const from = Math.min(lineObj.to, lineObj.from + r.from);
      const to = Math.min(lineObj.to, lineObj.from + r.to);
      if (to > from) {
        items.push({ from, to, deco });
      }
    }
  }
}

function buildDecorations(
  state: EditorState,
  regionsField: StateField<LiveRegion[]>,
  side: "ours" | "center" | "theirs"
): DecorationSet {
  const regions = state.field(regionsField, false) ?? [];
  const activeId = state.field(activeRegionField, false);
  const wordDiffEnabled = state.field(wordDiffField, false) ?? true;
  const doc = state.doc;
  const items: { from: number; to: number; deco: Decoration; order: number }[] = [];

  for (const r of regions) {
    const vis = getRegionVisual(r, side);
    if (!vis) continue;
    const isActive = activeId === r.id;
    const bg = isActive ? vis.bgActive : vis.bg;
    const len = r.endLine - r.startLine;

    if (len <= 0) {
      // Empty range (pure insertion/deletion or unresolved AA conflict): show crisp bar
      const anchorLine = Math.min(doc.lines, Math.max(1, r.startLine + 1));
      const pos = r.startLine >= doc.lines ? doc.length : doc.line(anchorLine).from;
      const widgetSide = r.startLine >= doc.lines ? 1 : -1;
      const label =
        side === "center" && r.kind === "conflict" && r.status === "unresolved"
          ? t("conflictEmptyBarLabel")
          : undefined;
      items.push({
        from: pos,
        to: pos,
        order: 0,
        deco: Decoration.widget({
          widget: new EmptyRegionBarWidget(vis.border, isActive, label),
          side: widgetSide,
          block: true,
        }),
      });
      continue;
    }

    for (let li = r.startLine; li < r.endLine; li++) {
      const ln = li + 1;
      if (ln < 1 || ln > doc.lines) continue;
      const lineObj = doc.line(ln);
      const isFirst = li === r.startLine;
      const isLast = li === r.endLine - 1;
      const styles: string[] = [`background: ${bg}`];
      if (isActive) {
        styles.push(`box-shadow: inset 3px 0 0 ${vis.border}`);
        if (isFirst) styles.push(`border-top: 1px solid ${vis.border}`);
        if (isLast) styles.push(`border-bottom: 1px solid ${vis.border}`);
      } else {
        styles.push(`box-shadow: inset 2px 0 0 ${vis.border}`);
      }
      items.push({
        from: lineObj.from,
        to: lineObj.from,
        order: 1,
        deco: Decoration.line({
          attributes: { style: styles.join("; ") },
        }),
      });
    }

    if (wordDiffEnabled) {
      const markItems: { from: number; to: number; deco: Decoration }[] = [];
      addIntraLineMarks(markItems, doc, r, side, vis.intraline);
      for (const m of markItems) {
        items.push({ ...m, order: 2 });
      }
    }
  }

  items.sort((a, b) => a.from - b.from || a.order - b.order || a.to - b.to);

  const builder = new RangeSetBuilder<Decoration>();
  for (const it of items) {
    builder.add(it.from, it.to, it.deco);
  }
  return builder.finish();
}

export function createMergeDecorationsExtension(
  regionsField: StateField<LiveRegion[]>,
  side: "ours" | "center" | "theirs"
): Extension {
  return EditorView.decorations.compute(
    ["doc", regionsField, activeRegionField, wordDiffField],
    (state) => buildDecorations(state, regionsField, side)
  );
}

export function createRawConflictMarkersDecoration(): Extension {
  const oursMarkerDeco = Decoration.line({
    attributes: {
      style:
        "background: var(--ours-bg-active); box-shadow: inset 3px 0 0 var(--ours-border); font-weight: 600;",
    },
  });
  const baseMarkerDeco = Decoration.line({
    attributes: {
      style:
        "background: var(--diff-hunk-bg); box-shadow: inset 3px 0 0 var(--text-muted); font-weight: 600;",
    },
  });
  const sepMarkerDeco = Decoration.line({
    attributes: {
      style:
        "background: var(--conflict-bg-active); box-shadow: inset 3px 0 0 var(--conflict-border); font-weight: 600;",
    },
  });
  const theirsMarkerDeco = Decoration.line({
    attributes: {
      style:
        "background: var(--theirs-bg-active); box-shadow: inset 3px 0 0 var(--theirs-border); font-weight: 600;",
    },
  });

  return EditorView.decorations.compute(["doc"], (state) => {
    const builder = new RangeSetBuilder<Decoration>();
    const doc = state.doc;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      const text = line.text;
      if (text.startsWith("<<<<<<<")) {
        builder.add(line.from, line.from, oursMarkerDeco);
      } else if (text.startsWith("|||||||")) {
        builder.add(line.from, line.from, baseMarkerDeco);
      } else if (text.startsWith("=======")) {
        builder.add(line.from, line.from, sepMarkerDeco);
      } else if (text.startsWith(">>>>>>>")) {
        builder.add(line.from, line.from, theirsMarkerDeco);
      }
    }
    return builder.finish();
  });
}

export function createMergeEditorTheme(fontSize: number): Extension {
  return EditorView.theme({
    "&": {
      height: "100%",
      fontSize: `${fontSize}px`,
      backgroundColor: "transparent",
      color: "var(--text-primary)",
      userSelect: "text",
      WebkitUserSelect: "text",
    },
    ".cm-scroller": {
      fontFamily: "'SF Mono', 'Cascadia Mono', 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
      lineHeight: "1.55",
      overflow: "auto",
      userSelect: "text",
      WebkitUserSelect: "text",
    },
    ".cm-content": {
      padding: "6px 0",
      userSelect: "text",
      WebkitUserSelect: "text",
    },
    ".cm-line": {
      padding: "0 8px",
      userSelect: "text",
      WebkitUserSelect: "text",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      borderRight: "1px solid var(--divider)",
      color: "var(--text-muted)",
      fontSize: `${Math.max(10, fontSize - 1)}px`,
      userSelect: "none",
      WebkitUserSelect: "none",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      minWidth: "34px",
      padding: "0 6px 0 4px",
    },
    ".cm-cursor": {
      borderLeftColor: "var(--accent)",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(128, 128, 128, 0.06)",
    },
    ".cm-selectionBackground": {
      backgroundColor: "var(--accent-soft) !important",
    },
    "&.cm-focused .cm-selectionBackground": {
      backgroundColor: "var(--accent-soft) !important",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-merge-empty-bar": {
      margin: "0",
    },
  });
}

/**
 * Helper to measure a line range's vertical pixel coordinates relative to the EditorView root element.
 */
export function measureRegionY(
  view: EditorView,
  startLine: number,
  endLine: number
): { top: number; bottom: number } {
  const total = view.state.doc.lines;
  // view.documentTop is already in viewport coordinates (reflects live scrollTop & elastic bounce)
  const docTopOffset = view.documentTop - view.scrollDOM.getBoundingClientRect().top;
  const lineHeight = view.defaultLineHeight;

  if (total === 0) {
    return { top: docTopOffset, bottom: docTopOffset + 2 };
  }

  const clampedStart = Math.max(0, Math.min(total, startLine));
  const clampedEnd = Math.max(clampedStart, Math.min(total, endLine));

  if (clampedEnd === clampedStart) {
    if (clampedStart >= total) {
      const last = view.lineBlockAt(view.state.doc.line(total).from);
      const y = docTopOffset + last.bottom;
      return { top: y - 1, bottom: y + 1 };
    }
    const blk = view.lineBlockAt(view.state.doc.line(clampedStart + 1).from);
    const y = docTopOffset + blk.top;
    return { top: y - 1, bottom: y + 1 };
  }

  const firstBlk = view.lineBlockAt(view.state.doc.line(clampedStart + 1).from);
  const lastBlk = view.lineBlockAt(view.state.doc.line(clampedEnd).from);
  const top = docTopOffset + firstBlk.top;
  const bottom = Math.max(top + Math.max(lineHeight * 0.4, 4), docTopOffset + lastBlk.bottom);
  return { top, bottom };
}

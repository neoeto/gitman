import {
  HighlightStyle,
  syntaxHighlighting,
  type Language,
} from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";
import type { DiffHunk } from "@/lib/types";

export interface HighlightToken {
  text: string;
  cls: string;
}

const MAX_HIGHLIGHT_CHARS = 300_000;
const MAX_LINE_CHARS = 4_000;

/**
 * Unified semantic highlighter for lightweight HTML / SolidJS code views
 * (Diff unified/split, Blame modal, etc.).
 * Maps Lezer tags to `.tok-*` CSS classes backed by `--syn-*` variables in glass.css.
 */
export const tokenHighlighter = tagHighlighter([
  {
    tag: [
      tags.keyword,
      tags.modifier,
      tags.operatorKeyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
    ],
    class: "tok-keyword",
  },
  {
    tag: [tags.atom, tags.bool, tags.null, tags.self, tags.special(tags.variableName)],
    class: "tok-atom",
  },
  { tag: [tags.number, tags.integer, tags.float], class: "tok-number" },
  { tag: [tags.string, tags.special(tags.string), tags.character], class: "tok-string" },
  { tag: [tags.regexp, tags.escape], class: "tok-regexp" },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.function(tags.variableName)),
      tags.macroName,
    ],
    class: "tok-func",
  },
  {
    tag: [
      tags.definition(tags.variableName),
      tags.definition(tags.propertyName),
      tags.labelName,
    ],
    class: "tok-def",
  },
  { tag: [tags.className, tags.namespace], class: "tok-class" },
  { tag: [tags.typeName, tags.standard(tags.typeName)], class: "tok-type" },
  { tag: tags.tagName, class: "tok-tag" },
  { tag: tags.attributeName, class: "tok-attr" },
  { tag: tags.propertyName, class: "tok-prop" },
  { tag: tags.variableName, class: "tok-var" },
  {
    tag: [
      tags.operator,
      tags.arithmeticOperator,
      tags.logicOperator,
      tags.bitwiseOperator,
      tags.compareOperator,
      tags.updateOperator,
      tags.definitionOperator,
    ],
    class: "tok-operator",
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    class: "tok-comment",
  },
  {
    tag: [tags.meta, tags.processingInstruction, tags.annotation],
    class: "tok-meta",
  },
  {
    tag: [
      tags.heading,
      tags.heading1,
      tags.heading2,
      tags.heading3,
      tags.heading4,
      tags.heading5,
      tags.heading6,
    ],
    class: "tok-heading",
  },
  { tag: tags.emphasis, class: "tok-emphasis" },
  { tag: tags.strong, class: "tok-strong" },
  { tag: tags.strikethrough, class: "tok-strikethrough" },
  { tag: [tags.link, tags.url], class: "tok-link" },
  { tag: tags.inserted, class: "tok-inserted" },
  { tag: tags.deleted, class: "tok-deleted" },
]);

/**
 * Unified CodeMirror 6 HighlightStyle using the exact same `--syn-*` CSS variables
 * as `tokenHighlighter`, ensuring 100% consistent light/dark syntax colors across all views.
 */
export const adaptiveHighlightStyle = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.modifier,
      tags.operatorKeyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
    ],
    color: "var(--syn-keyword)",
    fontWeight: "500",
  },
  {
    tag: [tags.atom, tags.bool, tags.null, tags.self, tags.special(tags.variableName)],
    color: "var(--syn-atom)",
  },
  { tag: [tags.number, tags.integer, tags.float], color: "var(--syn-number)" },
  {
    tag: [tags.string, tags.special(tags.string), tags.character],
    color: "var(--syn-string)",
  },
  { tag: [tags.regexp, tags.escape], color: "var(--syn-regexp)" },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.function(tags.variableName)),
      tags.macroName,
    ],
    color: "var(--syn-func)",
  },
  {
    tag: [
      tags.definition(tags.variableName),
      tags.definition(tags.propertyName),
      tags.labelName,
    ],
    color: "var(--syn-def)",
  },
  { tag: [tags.className, tags.namespace], color: "var(--syn-class)" },
  { tag: [tags.typeName, tags.standard(tags.typeName)], color: "var(--syn-type)" },
  { tag: tags.tagName, color: "var(--syn-tag)" },
  { tag: tags.attributeName, color: "var(--syn-attr)" },
  { tag: tags.propertyName, color: "var(--syn-prop)" },
  { tag: tags.variableName, color: "var(--syn-var)" },
  {
    tag: [
      tags.operator,
      tags.arithmeticOperator,
      tags.logicOperator,
      tags.bitwiseOperator,
      tags.compareOperator,
      tags.updateOperator,
      tags.definitionOperator,
    ],
    color: "var(--syn-operator)",
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: "var(--syn-comment)",
    fontStyle: "italic",
  },
  {
    tag: [tags.meta, tags.processingInstruction, tags.annotation],
    color: "var(--syn-meta)",
  },
  {
    tag: [
      tags.heading,
      tags.heading1,
      tags.heading2,
      tags.heading3,
      tags.heading4,
      tags.heading5,
      tags.heading6,
    ],
    color: "var(--syn-keyword)",
    fontWeight: "700",
  },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--accent)", textDecoration: "underline" },
  { tag: tags.inserted, color: "var(--success)" },
  { tag: tags.deleted, color: "var(--danger)" },
]);

export function createAdaptiveSyntaxHighlighting(): Extension {
  return syntaxHighlighting(adaptiveHighlightStyle, { fallback: true });
}

function plainTokensForLines(lines: string[]): HighlightToken[][] {
  return lines.map((line) => (line.length > 0 ? [{ text: line, cls: "" }] : []));
}

/**
 * Parses a full source text with the given Lezer/Stream Language and splits
 * highlighted spans cleanly across line boundaries (preserving multi-line comments & strings).
 */
export function highlightCodeLines(
  code: string,
  language: Language | null
): HighlightToken[][] {
  const lines = code.split("\n");
  if (!language || code.length === 0) {
    return plainTokensForLines(lines);
  }
  if (
    code.length > MAX_HIGHLIGHT_CHARS ||
    lines.some((line) => line.length > MAX_LINE_CHARS)
  ) {
    return plainTokensForLines(lines);
  }

  let tree;
  try {
    tree = language.parser.parse(code);
  } catch {
    return plainTokensForLines(lines);
  }

  const result: HighlightToken[][] = Array.from({ length: lines.length }, () => []);
  let lineIdx = 0;
  let cursor = 0;

  const pushSpan = (from: number, to: number, cls: string) => {
    let pos = from;
    while (pos < to && lineIdx < result.length) {
      const nl = code.indexOf("\n", pos);
      if (nl === -1 || nl >= to) {
        const seg = code.slice(pos, to);
        if (seg.length > 0) {
          const bucket = result[lineIdx];
          const prev = bucket[bucket.length - 1];
          if (prev && prev.cls === cls) {
            prev.text += seg;
          } else {
            bucket.push({ text: seg, cls });
          }
        }
        pos = to;
      } else {
        const seg = code.slice(pos, nl);
        if (seg.length > 0) {
          const bucket = result[lineIdx];
          const prev = bucket[bucket.length - 1];
          if (prev && prev.cls === cls) {
            prev.text += seg;
          } else {
            bucket.push({ text: seg, cls });
          }
        }
        lineIdx++;
        pos = nl + 1;
      }
    }
  };

  highlightTree(tree, tokenHighlighter, (from, to, cls) => {
    if (from > cursor) {
      pushSpan(cursor, from, "");
    }
    if (to > from) {
      pushSpan(from, to, cls);
    }
    cursor = to;
  });

  if (cursor < code.length) {
    pushSpan(cursor, code.length, "");
  }

  return result;
}

/**
 * Highlights parsed diff hunks by reconstructing each hunk's Old (context + del)
 * and New (context + add) sides separately so multi-line syntax constructs stay accurate
 * and deletions do not corrupt additions' parse state.
 */
export function highlightDiffHunks(
  hunks: DiffHunk[],
  language: Language | null
): HighlightToken[][][] {
  if (!language) {
    return hunks.map((hunk) =>
      hunk.lines.map((line) =>
        line.content.length > 0 ? [{ text: line.content, cls: "" }] : []
      )
    );
  }

  return hunks.map((hunk) => {
    const oldLines: string[] = [];
    const newLines: string[] = [];
    for (const line of hunk.lines) {
      if (line.kind === "del") {
        oldLines.push(line.content);
      } else if (line.kind === "add") {
        newLines.push(line.content);
      } else if (line.kind === "context") {
        oldLines.push(line.content);
        newLines.push(line.content);
      }
    }

    const oldHighlighted =
      oldLines.length > 0 ? highlightCodeLines(oldLines.join("\n"), language) : [];
    const newHighlighted =
      newLines.length > 0 ? highlightCodeLines(newLines.join("\n"), language) : [];

    let oldCursor = 0;
    let newCursor = 0;

    return hunk.lines.map((line) => {
      if (line.kind === "del") {
        return (
          oldHighlighted[oldCursor++] ??
          (line.content.length > 0 ? [{ text: line.content, cls: "" }] : [])
        );
      }
      if (line.kind === "add") {
        return (
          newHighlighted[newCursor++] ??
          (line.content.length > 0 ? [{ text: line.content, cls: "" }] : [])
        );
      }
      if (line.kind === "context") {
        oldCursor++;
        return (
          newHighlighted[newCursor++] ??
          (line.content.length > 0 ? [{ text: line.content, cls: "" }] : [])
        );
      }
      return line.content.length > 0 ? [{ text: line.content, cls: "" }] : [];
    });
  });
}

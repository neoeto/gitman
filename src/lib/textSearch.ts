import type { HighlightToken } from "@/lib/syntaxHighlight";

export interface FileSearchMatch {
  /** 0-based global match index across the entire file */
  index: number;
  /** 0-based line index */
  lineIdx: number;
  /** Inclusive UTF-16 start offset within the line */
  from: number;
  /** Exclusive UTF-16 end offset within the line */
  to: number;
}

export interface FileSearchResult {
  matches: FileSearchMatch[];
  byLine: Map<number, FileSearchMatch[]>;
  invalidRegex: boolean;
  capped: boolean;
}

export interface FileSearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  useRegex: boolean;
}

export interface SearchRenderSegment {
  match?: {
    index: number;
    active: boolean;
  };
  tokens: HighlightToken[];
}

export const MAX_SEARCH_MATCHES = 10_000;

const WORD_CHAR_RE = /[A-Za-z0-9_]/;

function isWordCharAt(line: string, idx: number): boolean {
  if (idx < 0 || idx >= line.length) return false;
  return WORD_CHAR_RE.test(line[idx]);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesWholeWordBounds(line: string, from: number, to: number): boolean {
  if (from < to) {
    if (WORD_CHAR_RE.test(line[from]) && isWordCharAt(line, from - 1)) {
      return false;
    }
    if (WORD_CHAR_RE.test(line[to - 1]) && isWordCharAt(line, to)) {
      return false;
    }
  }
  return true;
}

export function searchLines(
  lines: string[],
  query: string,
  options: FileSearchOptions
): FileSearchResult {
  const byLine = new Map<number, FileSearchMatch[]>();
  const matches: FileSearchMatch[] = [];

  if (query.length === 0 || lines.length === 0) {
    return { matches, byLine, invalidRegex: false, capped: false };
  }

  let capped = false;
  const pushMatch = (lineIdx: number, from: number, to: number): boolean => {
    const entry: FileSearchMatch = {
      index: matches.length,
      lineIdx,
      from,
      to,
    };
    matches.push(entry);
    let list = byLine.get(lineIdx);
    if (!list) {
      list = [];
      byLine.set(lineIdx, list);
    }
    list.push(entry);
    if (matches.length >= MAX_SEARCH_MATCHES) {
      capped = true;
      return false;
    }
    return true;
  };

  if (options.useRegex) {
    const flags = options.caseSensitive ? "g" : "gi";
    const pattern = options.wholeWord ? `\\b(?:${query})\\b` : query;
    let re: RegExp;
    try {
      re = new RegExp(pattern, flags);
    } catch {
      return { matches, byLine, invalidRegex: true, capped: false };
    }

    outer: for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      if (line.length === 0) continue;
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex++;
          if (re.lastIndex > line.length) break;
          continue;
        }
        if (!pushMatch(lineIdx, m.index, m.index + m[0].length)) {
          break outer;
        }
      }
    }

    return { matches, byLine, invalidRegex: false, capped };
  }

  const needle = options.caseSensitive ? query : query.toLowerCase();
  const needleLen = needle.length;
  let fallbackRe: RegExp | null = null;

  outer: for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (line.length < needleLen) continue;

    const haystack = options.caseSensitive ? line : line.toLowerCase();
    // Rare Unicode case-folding length mismatch (e.g. 'İ'.toLowerCase().length === 2)
    if (!options.caseSensitive && haystack.length !== line.length) {
      if (!fallbackRe) {
        fallbackRe = new RegExp(escapeRegExp(query), "gi");
      }
      fallbackRe.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = fallbackRe.exec(line)) !== null) {
        const from = m.index;
        const to = from + m[0].length;
        if (to === from) {
          fallbackRe.lastIndex++;
          continue;
        }
        if (options.wholeWord && !matchesWholeWordBounds(line, from, to)) {
          continue;
        }
        if (!pushMatch(lineIdx, from, to)) {
          break outer;
        }
      }
      continue;
    }

    let pos = 0;
    while (pos <= haystack.length - needleLen) {
      const found = haystack.indexOf(needle, pos);
      if (found === -1) break;
      const to = found + needleLen;
      if (!options.wholeWord || matchesWholeWordBounds(line, found, to)) {
        if (!pushMatch(lineIdx, found, to)) {
          break outer;
        }
      }
      pos = to;
    }
  }

  return { matches, byLine, invalidRegex: false, capped };
}

/**
 * Slices syntax-highlighted tokens against search match ranges while preserving
 * `.tok-*` syntax classes inside every highlighted match span.
 */
export function buildSearchRenderSegments(
  tokens: HighlightToken[] | undefined,
  fallback: string,
  matches: FileSearchMatch[],
  activeMatchIndex?: number
): SearchRenderSegment[] {
  const baseTokens: HighlightToken[] =
    tokens && tokens.length > 0
      ? tokens
      : fallback.length > 0
      ? [{ text: fallback, cls: "" }]
      : [];

  if (matches.length === 0 || baseTokens.length === 0) {
    return baseTokens.length > 0 ? [{ tokens: baseTokens }] : [];
  }

  const segments: SearchRenderSegment[] = [];
  let mIdx = 0;
  let offset = 0;

  const pushToken = (tok: HighlightToken, match?: { index: number; active: boolean }) => {
    if (tok.text.length === 0) return;
    const prev = segments[segments.length - 1];
    if (
      prev &&
      ((!prev.match && !match) ||
        (prev.match && match && prev.match.index === match.index))
    ) {
      prev.tokens.push(tok);
    } else {
      segments.push({ match, tokens: [tok] });
    }
  };

  for (const tok of baseTokens) {
    const tokStart = offset;
    const tokEnd = offset + tok.text.length;
    offset = tokEnd;

    let pos = tokStart;
    while (pos < tokEnd) {
      while (mIdx < matches.length && matches[mIdx].to <= pos) {
        mIdx++;
      }

      if (mIdx >= matches.length || matches[mIdx].from >= tokEnd) {
        pushToken({ text: tok.text.slice(pos - tokStart), cls: tok.cls });
        pos = tokEnd;
      } else if (pos < matches[mIdx].from) {
        const cut = Math.min(tokEnd, matches[mIdx].from);
        pushToken({ text: tok.text.slice(pos - tokStart, cut - tokStart), cls: tok.cls });
        pos = cut;
      } else {
        const cur = matches[mIdx];
        const cut = Math.min(tokEnd, cur.to);
        pushToken(
          { text: tok.text.slice(pos - tokStart, cut - tokStart), cls: tok.cls },
          { index: cur.index, active: activeMatchIndex === cur.index }
        );
        pos = cut;
      }
    }
  }

  return segments;
}

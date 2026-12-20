import type { DiffHunk, DiffLine } from "@/lib/types";
import type { HighlightToken } from "@/lib/syntaxHighlight";

export interface InlineDiffRange {
  /** Inclusive UTF-16 start offset in line content */
  from: number;
  /** Exclusive UTF-16 end offset in line content */
  to: number;
}

export interface LineInlineDiff {
  kind: "add" | "del";
  ranges: InlineDiffRange[];
}

export interface DiffRenderSegment {
  diff?: "add" | "del";
  tokens: HighlightToken[];
}

export interface SplitDiffRow {
  left?: { line: DiffLine; lineIdx: number };
  right?: { line: DiffLine; lineIdx: number };
}

interface TextToken {
  text: string;
  from: number;
  to: number;
  isWs: boolean;
}

const MAX_WORD_DIFF_LINE_CHARS = 2_000;
const MAX_WORD_DIFF_TOKENS = 420;
const MAX_DP_PAIR_PRODUCT = 1_600;
const MAX_BLOCK_PAIR_LINES = 80;
const MIN_PAIR_SIMILARITY = 0.3;

// Tokenizes code, prose, whitespace, and CJK characters cleanly:
// - ASCII identifiers & numbers stay intact as words
// - Individual CJK ideographs/kana/hangul split cleanly for Chinese/Japanese/Korean diffs
// - Contiguous spaces/tabs stay grouped so indentation diffs stay crisp
// - Punctuation / symbols / emojis become individual tokens (with /u for surrogate pairs)
const TOKEN_RE =
  /[A-Za-z0-9_]+|[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]|[ \t]+|./gu;

export function tokenizeForWordDiff(line: string): TextToken[] {
  if (line.length === 0) return [];
  const tokens: TextToken[] = [];
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(line)) !== null) {
    const text = match[0];
    const from = match.index;
    const firstCode = text.charCodeAt(0);
    const isWs = firstCode === 32 || firstCode === 9;
    tokens.push({ text, from, to: from + text.length, isWs });
  }
  return tokens;
}

/**
 * Myers O(ND) diff over two token arrays.
 * Returns matched boolean arrays for `a` and `b` (or null if edit distance exceeds budget).
 */
function matchTokensMyers(
  a: TextToken[],
  b: TextToken[]
): { aMatched: Uint8Array; bMatched: Uint8Array } | null {
  const nTotal = a.length;
  const mTotal = b.length;
  const aMatched = new Uint8Array(nTotal);
  const bMatched = new Uint8Array(mTotal);

  let prefix = 0;
  const minLen = Math.min(nTotal, mTotal);
  while (prefix < minLen && a[prefix].text === b[prefix].text) {
    aMatched[prefix] = 1;
    bMatched[prefix] = 1;
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[nTotal - 1 - suffix].text === b[mTotal - 1 - suffix].text
  ) {
    aMatched[nTotal - 1 - suffix] = 1;
    bMatched[mTotal - 1 - suffix] = 1;
    suffix++;
  }

  const n = nTotal - prefix - suffix;
  const m = mTotal - prefix - suffix;
  if (n === 0 || m === 0) {
    return { aMatched, bMatched };
  }

  const maxTotal = n + m;
  const budget = Math.min(maxTotal, 512);
  const offset = budget;
  const v = new Int32Array(2 * budget + 1);
  v.fill(-1);
  v[offset + 1] = 0;

  const trace: Int32Array[] = [];
  let found = false;
  let finalD = 0;

  for (let d = 0; d <= budget; d++) {
    const snap = new Int32Array(2 * d + 3);
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[prefix + x].text === b[prefix + y].text) {
        x++;
        y++;
      }
      v[offset + k] = x;
      snap[k + d + 1] = x;
      if (x >= n && y >= m) {
        found = true;
        finalD = d;
        break;
      }
    }
    trace.push(snap);
    if (found) break;
  }

  if (!found) return null;

  let x = n;
  let y = m;
  for (let d = finalD; d > 0; d--) {
    const snapPrev = trace[d - 1];
    const k = x - y;
    const prevLookup = (pk: number) => snapPrev[pk + (d - 1) + 1];
    let prevK: number;
    if (k === -d || (k !== d && prevLookup(k - 1) < prevLookup(k + 1))) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = prevLookup(prevK);
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x--;
      y--;
      aMatched[prefix + x] = 1;
      bMatched[prefix + y] = 1;
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    aMatched[prefix + x] = 1;
    bMatched[prefix + y] = 1;
  }

  return { aMatched, bMatched };
}

function collectChangedRanges(
  tokens: TextToken[],
  matched: Uint8Array
): InlineDiffRange[] {
  const ranges: InlineDiffRange[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (matched[i]) continue;
    const tok = tokens[i];
    const prev = ranges[ranges.length - 1];
    if (prev && prev.to === tok.from) {
      prev.to = tok.to;
    } else {
      ranges.push({ from: tok.from, to: tok.to });
    }
  }
  return ranges;
}

/**
 * Computes inline word-diff ranges for a single deleted/added line pair.
 * Returns null if the two lines are too dissimilar (to avoid noisy highlights)
 * or exceed safe length/token bounds.
 */
export function computeLinePairWordDiff(
  oldLine: string,
  newLine: string,
  minSimilarity = MIN_PAIR_SIMILARITY
): { oldRanges: InlineDiffRange[]; newRanges: InlineDiffRange[] } | null {
  if (oldLine === newLine) return null;
  if (oldLine.length === 0 || newLine.length === 0) return null;
  if (
    oldLine.length > MAX_WORD_DIFF_LINE_CHARS ||
    newLine.length > MAX_WORD_DIFF_LINE_CHARS
  ) {
    return null;
  }

  const a = tokenizeForWordDiff(oldLine);
  const b = tokenizeForWordDiff(newLine);
  if (
    a.length === 0 ||
    b.length === 0 ||
    a.length > MAX_WORD_DIFF_TOKENS ||
    b.length > MAX_WORD_DIFF_TOKENS
  ) {
    return null;
  }

  const res = matchTokensMyers(a, b);
  if (!res) return null;

  let oldNonWsChars = 0;
  let newNonWsChars = 0;
  let matchedNonWsChars = 0;

  for (let i = 0; i < a.length; i++) {
    if (!a[i].isWs) {
      const len = a[i].to - a[i].from;
      oldNonWsChars += len;
      if (res.aMatched[i]) matchedNonWsChars += len;
    }
  }
  for (let j = 0; j < b.length; j++) {
    if (!b[j].isWs) {
      newNonWsChars += b[j].to - b[j].from;
    }
  }

  const maxNonWs = Math.max(oldNonWsChars, newNonWsChars);
  if (maxNonWs > 0) {
    const similarity = matchedNonWsChars / maxNonWs;
    if (similarity < minSimilarity) {
      return null;
    }
  }

  const oldRanges = collectChangedRanges(a, res.aMatched);
  const newRanges = collectChangedRanges(b, res.bMatched);
  if (oldRanges.length === 0 && newRanges.length === 0) {
    return null;
  }

  return { oldRanges, newRanges };
}

/**
 * Fast bag-of-tokens Dice similarity on non-whitespace tokens (0..1)
 * used to monotonically align multi-line deletion/addition blocks.
 */
function buildNonWsBag(line: string): { counts: Map<string, number>; totalChars: number } {
  const counts = new Map<string, number>();
  let totalChars = 0;
  if (line.length > MAX_WORD_DIFF_LINE_CHARS) {
    return { counts, totalChars };
  }
  const tokens = tokenizeForWordDiff(line);
  for (const tok of tokens) {
    if (tok.isWs) continue;
    counts.set(tok.text, (counts.get(tok.text) ?? 0) + 1);
    totalChars += tok.to - tok.from;
  }
  return { counts, totalChars };
}

function quickLineSimilarity(
  a: { counts: Map<string, number>; totalChars: number },
  b: { counts: Map<string, number>; totalChars: number }
): number {
  if (a.totalChars === 0 && b.totalChars === 0) return 1;
  if (a.totalChars === 0 || b.totalChars === 0) return 0;
  let sharedChars = 0;
  const [smaller, larger] =
    a.counts.size <= b.counts.size ? [a.counts, b.counts] : [b.counts, a.counts];
  for (const [tok, cntA] of smaller) {
    const cntB = larger.get(tok);
    if (cntB) {
      sharedChars += Math.min(cntA, cntB) * tok.length;
    }
  }
  return (2 * sharedChars) / (a.totalChars + b.totalChars);
}

/**
 * Monotonically pairs deleted line indices with added line indices inside a single
 * change block using maximum-similarity sequence alignment.
 * Returns ordered `[delPos, addPos]` pairs (0-based within `delLines` / `addLines`).
 */
function alignChangeBlock(
  delLines: string[],
  addLines: string[]
): Array<[number, number]> {
  const dLen = delLines.length;
  const aLen = addLines.length;
  if (dLen === 0 || aLen === 0) return [];

  if (dLen === 1 && aLen === 1) {
    return [[0, 0]];
  }

  // Fallback for very large blocks: 1-to-1 zip when equal length, otherwise skip expensive DP
  if (
    dLen > MAX_BLOCK_PAIR_LINES ||
    aLen > MAX_BLOCK_PAIR_LINES ||
    dLen * aLen > MAX_DP_PAIR_PRODUCT
  ) {
    if (dLen === aLen) {
      const pairs: Array<[number, number]> = [];
      for (let i = 0; i < dLen; i++) pairs.push([i, i]);
      return pairs;
    }
    return [];
  }

  const delBags = delLines.map(buildNonWsBag);
  const addBags = addLines.map(buildNonWsBag);

  const cols = aLen + 1;
  const dp = new Float64Array((dLen + 1) * cols);
  // Choice codes: 0 = skip del, 1 = skip add, 2 = pair (i-1, j-1)
  const choice = new Uint8Array((dLen + 1) * cols);

  for (let i = 1; i <= dLen; i++) {
    for (let j = 1; j <= aLen; j++) {
      const idx = i * cols + j;
      const skipDel = dp[(i - 1) * cols + j];
      const skipAdd = dp[i * cols + (j - 1)];

      let best = skipDel;
      let bestChoice = 0;
      if (skipAdd > best) {
        best = skipAdd;
        bestChoice = 1;
      }

      const sim = quickLineSimilarity(delBags[i - 1], addBags[j - 1]);
      if (sim >= MIN_PAIR_SIMILARITY) {
        // Tiny positional tie-breaker prefers diagonal 1-to-1 alignment when scores are equal
        const pairScore = dp[(i - 1) * cols + (j - 1)] + sim + 1e-4;
        if (pairScore > best) {
          best = pairScore;
          bestChoice = 2;
        }
      }

      dp[idx] = best;
      choice[idx] = bestChoice;
    }
  }

  const pairs: Array<[number, number]> = [];
  let i = dLen;
  let j = aLen;
  while (i > 0 && j > 0) {
    const c = choice[i * cols + j];
    if (c === 2) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (c === 0) {
      i--;
    } else {
      j--;
    }
  }
  pairs.reverse();
  return pairs;
}

/**
 * Computes inline word-diff ranges for each line in `targetLines` when compared
 * against `baseLines` (used by 3-way conflict side panes).
 * Output length matches `targetLines.length`; unpaired or overly dissimilar lines are undefined.
 */
export function computeBlockWordDiff(
  baseLines: string[],
  targetLines: string[]
): Array<InlineDiffRange[] | undefined> {
  const result: Array<InlineDiffRange[] | undefined> = new Array(targetLines.length);
  if (baseLines.length === 0 || targetLines.length === 0) return result;

  const pairs = alignChangeBlock(baseLines, targetLines);
  for (const [bPos, tPos] of pairs) {
    const pairDiff = computeLinePairWordDiff(baseLines[bPos], targetLines[tPos]);
    if (pairDiff && pairDiff.newRanges.length > 0) {
      result[tPos] = pairDiff.newRanges;
    }
  }
  return result;
}

/**
 * Merges multiple arrays of inline diff ranges into sorted, non-overlapping coalesced ranges.
 */
export function mergeInlineDiffRanges(
  ...lists: Array<InlineDiffRange[] | undefined>
): InlineDiffRange[] {
  const flat: InlineDiffRange[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const r of list) {
      if (r.to > r.from) flat.push({ from: r.from, to: r.to });
    }
  }
  if (flat.length <= 1) return flat;
  flat.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: InlineDiffRange[] = [flat[0]];
  for (let i = 1; i < flat.length; i++) {
    const curr = flat[i];
    const prev = merged[merged.length - 1];
    if (curr.from <= prev.to) {
      if (curr.to > prev.to) prev.to = curr.to;
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Computes inline word-diff highlight ranges for every hunk and line in a parsed diff.
 * Output shape mirrors `hunks[hIdx].lines[lIdx]` (undefined when a line has no inline diff).
 */
export function computeHunksWordDiff(
  hunks: DiffHunk[]
): Array<Array<LineInlineDiff | undefined>> {
  return hunks.map((hunk) => {
    const lineDiffs: Array<LineInlineDiff | undefined> = new Array(hunk.lines.length);
    const lines = hunk.lines;
    let i = 0;

    while (i < lines.length) {
      if (lines[i].kind !== "del") {
        i++;
        continue;
      }

      const delIndices: number[] = [];
      while (i < lines.length && (lines[i].kind === "del" || lines[i].kind === "meta")) {
        if (lines[i].kind === "del") {
          delIndices.push(i);
        }
        i++;
      }

      const addIndices: number[] = [];
      while (i < lines.length && (lines[i].kind === "add" || lines[i].kind === "meta")) {
        if (lines[i].kind === "add") {
          addIndices.push(i);
        }
        i++;
      }

      if (delIndices.length === 0 || addIndices.length === 0) {
        continue;
      }

      const delTexts = delIndices.map((idx) => lines[idx].content);
      const addTexts = addIndices.map((idx) => lines[idx].content);
      const pairs = alignChangeBlock(delTexts, addTexts);

      for (const [dPos, aPos] of pairs) {
        const dIdx = delIndices[dPos];
        const aIdx = addIndices[aPos];
        const pairDiff = computeLinePairWordDiff(
          lines[dIdx].content,
          lines[aIdx].content
        );
        if (!pairDiff) continue;
        if (pairDiff.oldRanges.length > 0) {
          lineDiffs[dIdx] = { kind: "del", ranges: pairDiff.oldRanges };
        }
        if (pairDiff.newRanges.length > 0) {
          lineDiffs[aIdx] = { kind: "add", ranges: pairDiff.newRanges };
        }
      }
    }

    return lineDiffs;
  });
}

/**
 * Pairs consecutive deletion and addition blocks into side-by-side SplitDiffRow entries
 * so modified lines align horizontally in Split mode (making word diffs immediately comparable).
 */
export function buildSplitRows(hunk: DiffHunk): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  const lines = hunk.lines;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === "context" || line.kind === "meta") {
      rows.push({
        left: { line, lineIdx: i },
        right: { line, lineIdx: i },
      });
      i++;
      continue;
    }

    if (line.kind === "del") {
      const delItems: Array<{ line: DiffLine; lineIdx: number }> = [];
      const trailingDelMeta: Array<{ line: DiffLine; lineIdx: number }> = [];
      while (i < lines.length && (lines[i].kind === "del" || lines[i].kind === "meta")) {
        if (lines[i].kind === "del") {
          delItems.push({ line: lines[i], lineIdx: i });
        } else {
          trailingDelMeta.push({ line: lines[i], lineIdx: i });
        }
        i++;
      }

      const addItems: Array<{ line: DiffLine; lineIdx: number }> = [];
      const trailingAddMeta: Array<{ line: DiffLine; lineIdx: number }> = [];
      while (i < lines.length && (lines[i].kind === "add" || lines[i].kind === "meta")) {
        if (lines[i].kind === "add") {
          addItems.push({ line: lines[i], lineIdx: i });
        } else {
          trailingAddMeta.push({ line: lines[i], lineIdx: i });
        }
        i++;
      }

      if (addItems.length === 0) {
        for (const item of delItems) rows.push({ left: item });
      } else {
        const pairs = alignChangeBlock(
          delItems.map((d) => d.line.content),
          addItems.map((a) => a.line.content)
        );
        let dCursor = 0;
        let aCursor = 0;

        for (const [dPos, aPos] of pairs) {
          while (dCursor < dPos && aCursor < aPos) {
            rows.push({ left: delItems[dCursor++], right: addItems[aCursor++] });
          }
          while (dCursor < dPos) {
            rows.push({ left: delItems[dCursor++] });
          }
          while (aCursor < aPos) {
            rows.push({ right: addItems[aCursor++] });
          }
          rows.push({ left: delItems[dPos], right: addItems[aPos] });
          dCursor = dPos + 1;
          aCursor = aPos + 1;
        }

        while (dCursor < delItems.length && aCursor < addItems.length) {
          rows.push({ left: delItems[dCursor++], right: addItems[aCursor++] });
        }
        while (dCursor < delItems.length) {
          rows.push({ left: delItems[dCursor++] });
        }
        while (aCursor < addItems.length) {
          rows.push({ right: addItems[aCursor++] });
        }
      }

      for (const m of trailingDelMeta) {
        rows.push({ left: m });
      }
      for (const m of trailingAddMeta) {
        rows.push({ right: m });
      }
      continue;
    }

    // Standalone addition block (no preceding deletion)
    rows.push({ right: { line, lineIdx: i } });
    i++;
  }

  return rows;
}

/**
 * Slices and groups syntax-highlighted tokens against inline word-diff ranges so that:
 * 1. Syntax token classes are preserved inside word-diff highlights.
 * 2. Each contiguous changed range renders as a single continuous highlight span.
 */
export function buildDiffRenderSegments(
  tokens: HighlightToken[] | undefined,
  fallback: string,
  inlineDiff?: LineInlineDiff
): DiffRenderSegment[] {
  const baseTokens: HighlightToken[] =
    tokens && tokens.length > 0
      ? tokens
      : fallback.length > 0
      ? [{ text: fallback, cls: "" }]
      : [];

  if (!inlineDiff || inlineDiff.ranges.length === 0 || baseTokens.length === 0) {
    return baseTokens.length > 0 ? [{ tokens: baseTokens }] : [];
  }

  const segments: DiffRenderSegment[] = [];
  const ranges = inlineDiff.ranges;
  const kind = inlineDiff.kind;
  let rIdx = 0;
  let offset = 0;

  const pushToken = (tok: HighlightToken, diff?: "add" | "del") => {
    if (tok.text.length === 0) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.diff === diff) {
      prev.tokens.push(tok);
    } else {
      segments.push({ diff, tokens: [tok] });
    }
  };

  for (const tok of baseTokens) {
    const tokStart = offset;
    const tokEnd = offset + tok.text.length;
    offset = tokEnd;

    let pos = tokStart;
    while (pos < tokEnd) {
      while (rIdx < ranges.length && ranges[rIdx].to <= pos) {
        rIdx++;
      }

      if (rIdx >= ranges.length || ranges[rIdx].from >= tokEnd) {
        pushToken({ text: tok.text.slice(pos - tokStart), cls: tok.cls }, undefined);
        pos = tokEnd;
      } else if (pos < ranges[rIdx].from) {
        const cut = Math.min(tokEnd, ranges[rIdx].from);
        pushToken(
          { text: tok.text.slice(pos - tokStart, cut - tokStart), cls: tok.cls },
          undefined
        );
        pos = cut;
      } else {
        const cut = Math.min(tokEnd, ranges[rIdx].to);
        pushToken(
          { text: tok.text.slice(pos - tokStart, cut - tokStart), cls: tok.cls },
          kind
        );
        pos = cut;
      }
    }
  }

  return segments;
}

/**
 * Pure TypeScript 3-way line diff & merge engine (IntelliJ IDEA-style).
 * Zero DOM or editor dependencies so it can be unit-tested directly.
 */

export type MergeRegionKind =
  | "equal"
  | "ours-only"
  | "theirs-only"
  | "both-same"
  | "conflict";

export type RegionStatus =
  | "equal"
  | "unresolved"
  | "resolved-ours"
  | "resolved-theirs"
  | "resolved-both-ot"
  | "resolved-both-to"
  | "resolved-both-same"
  | "resolved-base"
  | "ignored"
  | "manual";

export type RegionAction =
  | "accept-ours"
  | "accept-theirs"
  | "append-ours"
  | "append-theirs"
  | "ignore-ours"
  | "ignore-theirs"
  | "both-ot"
  | "both-to"
  | "accept-base";

export interface LineRange {
  /** 0-based inclusive start line index */
  start: number;
  /** 0-based exclusive end line index */
  end: number;
}

export interface MergeRegion {
  id: number;
  kind: MergeRegionKind;
  baseRange: LineRange;
  oursRange: LineRange;
  theirsRange: LineRange;
  /** Initial line range in the center (Result) document */
  centerRange: LineRange;
  baseLines: string[];
  oursLines: string[];
  theirsLines: string[];
  initialStatus: RegionStatus;
  /** Whether this region was auto-applied as non-conflicting on initial load */
  autoApplied: boolean;
}

export interface MergeModel {
  eol: "\n" | "\r\n";
  hasTrailingNewline: boolean;
  hasBase: boolean;
  baseLines: string[];
  oursLines: string[];
  theirsLines: string[];
  initialCenterLines: string[];
  regions: MergeRegion[];
  /** Number of true conflict regions (`kind === "conflict"`) */
  conflictCount: number;
  /** Indices into `regions` for every `kind === "conflict"` region */
  conflictRegionIds: number[];
  /** Whether Myers diff hit its edit-distance budget and coalesced into a coarse block */
  diffTruncated: boolean;
}

export interface ConflictMarkerHit {
  /** 1-based line number */
  line: number;
  kind: "ours" | "base" | "sep" | "theirs";
  text: string;
}

export interface DiffLinesResult {
  edits: LineEdit[];
  truncated: boolean;
}

export interface SplitResult {
  lines: string[];
  eol: "\n" | "\r\n";
  hasTrailingNewline: boolean;
}

export interface LineEdit {
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

export interface ConflictBlock {
  startLine: number;
  endLine: number;
  ours: string;
  base: string | null;
  theirs: string;
  raw: string;
}

export function splitLinesPreserve(text: string): SplitResult {
  const eol: "\n" | "\r\n" = text.includes("\r\n") ? "\r\n" : "\n";
  if (text.length === 0) {
    return { lines: [], eol, hasTrailingNewline: false };
  }
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  const body = hasTrailingNewline ? normalized.slice(0, -1) : normalized;
  return { lines: body.split("\n"), eol, hasTrailingNewline };
}

export function joinLinesPreserve(
  lines: string[],
  eol: "\n" | "\r\n",
  hasTrailingNewline: boolean
): string {
  if (lines.length === 0) return "";
  return lines.join(eol) + (hasTrailingNewline ? eol : "");
}

function normalizeLine(line: string, ignoreWhitespace: boolean): string {
  if (!ignoreWhitespace) return line;
  return line.replace(/\s+/g, " ").trim();
}

function linesEqual(
  a: string[],
  b: string[],
  ignoreWhitespace: boolean
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (normalizeLine(a[i], ignoreWhitespace) !== normalizeLine(b[i], ignoreWhitespace)) {
      return false;
    }
  }
  return true;
}

/**
 * Myers line-level diff algorithm returning minimal coalesced edit hunks plus
 * whether the edit-distance safety budget was exceeded.
 */
export function diffLinesDetailed(
  aRaw: string[],
  bRaw: string[],
  ignoreWhitespace = false
): DiffLinesResult {
  const a = ignoreWhitespace ? aRaw.map((l) => normalizeLine(l, true)) : aRaw;
  const b = ignoreWhitespace ? bRaw.map((l) => normalizeLine(l, true)) : bRaw;

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aStartOff = prefix;
  const bStartOff = prefix;
  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const n = aMid.length;
  const m = bMid.length;

  if (n === 0 && m === 0) return { edits: [], truncated: false };
  if (n === 0 || m === 0) {
    return {
      edits: [{ aStart: aStartOff, aEnd: aStartOff + n, bStart: bStartOff, bEnd: bStartOff + m }],
      truncated: false,
    };
  }

  const maxTotal = n + m;
  const budget = Math.min(maxTotal, 1800);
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
      while (x < n && y < m && aMid[x] === bMid[y]) {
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

  if (!found) {
    // Fallback for massively diverged files so UI remains responsive
    return {
      edits: [{ aStart: aStartOff, aEnd: aStartOff + n, bStart: bStartOff, bEnd: bStartOff + m }],
      truncated: true,
    };
  }

  // Backtrack edit path into boolean match flags
  const aMatched = new Uint8Array(n);
  const bMatched = new Uint8Array(m);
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
      aMatched[x] = 1;
      bMatched[y] = 1;
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    aMatched[x] = 1;
    bMatched[y] = 1;
  }

  // Coalesce contiguous unmatched runs into LineEdits
  const edits: LineEdit[] = [];
  let ai = 0;
  let bi = 0;
  while (ai < n || bi < m) {
    if (ai < n && bi < m && aMatched[ai] && bMatched[bi]) {
      ai++;
      bi++;
      continue;
    }
    const ea = ai;
    const eb = bi;
    while (ai < n && !aMatched[ai]) ai++;
    while (bi < m && !bMatched[bi]) bi++;
    edits.push({
      aStart: aStartOff + ea,
      aEnd: aStartOff + ai,
      bStart: bStartOff + eb,
      bEnd: bStartOff + bi,
    });
  }
  return { edits, truncated: false };
}

/**
 * Myers line-level diff algorithm returning minimal coalesced edit hunks.
 * Includes common prefix/suffix trimming and an edit-distance safety budget.
 */
export function diffLines(
  aRaw: string[],
  bRaw: string[],
  ignoreWhitespace = false
): LineEdit[] {
  return diffLinesDetailed(aRaw, bRaw, ignoreWhitespace).edits;
}

function mapBaseEqualRange(
  sideLen: number,
  edits: LineEdit[],
  bStart: number,
  bEnd: number
): LineRange {
  let delta = 0;
  for (const e of edits) {
    if (e.aEnd <= bStart) {
      delta += (e.bEnd - e.bStart) - (e.aEnd - e.aStart);
    }
  }
  const s = Math.max(0, Math.min(sideLen, bStart + delta));
  const eIdx = Math.max(s, Math.min(sideLen, s + (bEnd - bStart)));
  return { start: s, end: eIdx };
}

function mapBaseChangeRange(
  sideLen: number,
  edits: LineEdit[],
  bStart: number,
  bEnd: number
): LineRange {
  let deltaBeforeStart = 0;
  let deltaAtOrBeforeEnd = 0;
  for (const e of edits) {
    const d = (e.bEnd - e.bStart) - (e.aEnd - e.aStart);
    const isInsertionAtStart = e.aStart === bStart && e.aEnd === bStart;
    if (e.aEnd <= bStart && !isInsertionAtStart) {
      deltaBeforeStart += d;
    }
    if (e.aEnd <= bEnd) {
      deltaAtOrBeforeEnd += d;
    }
  }
  const s = Math.max(0, Math.min(sideLen, bStart + deltaBeforeStart));
  const eIdx = Math.max(s, Math.min(sideLen, bEnd + deltaAtOrBeforeEnd));
  return { start: s, end: eIdx };
}

export interface ComputeMergeOptions {
  base: string;
  ours: string;
  theirs: string;
  hasBase: boolean;
  ignoreWhitespace?: boolean;
  autoApplyNonConflicting?: boolean;
}

export function computeMergeModel(opts: ComputeMergeOptions): MergeModel {
  const ignoreWs = opts.ignoreWhitespace ?? false;
  const autoApply = opts.autoApplyNonConflicting ?? true;

  const oursSplit = splitLinesPreserve(opts.ours);
  const theirsSplit = splitLinesPreserve(opts.theirs);
  const baseSplit = splitLinesPreserve(opts.base);

  const eol = oursSplit.lines.length > 0 ? oursSplit.eol : theirsSplit.eol;
  const hasTrailingNewline =
    oursSplit.lines.length > 0
      ? oursSplit.hasTrailingNewline
      : theirsSplit.lines.length > 0
      ? theirsSplit.hasTrailingNewline
      : baseSplit.hasTrailingNewline;

  const regions: MergeRegion[] = [];
  const initialCenterLines: string[] = [];
  const conflictRegionIds: number[] = [];
  let diffTruncated = false;

  const pushRegion = (
    kind: MergeRegionKind,
    baseRange: LineRange,
    oursRange: LineRange,
    theirsRange: LineRange
  ) => {
    const bLines = opts.hasBase
      ? baseSplit.lines.slice(baseRange.start, baseRange.end)
      : [];
    const oLines = oursSplit.lines.slice(oursRange.start, oursRange.end);
    const tLines = theirsSplit.lines.slice(theirsRange.start, theirsRange.end);

    if (
      kind === "equal" &&
      bLines.length === 0 &&
      oLines.length === 0 &&
      tLines.length === 0
    ) {
      return;
    }

    let centerLines: string[];
    let initialStatus: RegionStatus;
    let autoApplied = false;

    if (kind === "equal") {
      centerLines = oLines;
      initialStatus = "equal";
    } else if (kind === "both-same") {
      centerLines = autoApply ? oLines : bLines;
      initialStatus = autoApply ? "resolved-both-same" : "unresolved";
      autoApplied = autoApply;
    } else if (kind === "ours-only") {
      if (autoApply) {
        centerLines = oLines;
        initialStatus = "resolved-ours";
        autoApplied = true;
      } else {
        centerLines = bLines;
        initialStatus = "unresolved";
      }
    } else if (kind === "theirs-only") {
      if (autoApply) {
        centerLines = tLines;
        initialStatus = "resolved-theirs";
        autoApplied = true;
      } else {
        centerLines = bLines;
        initialStatus = "unresolved";
      }
    } else {
      // True conflict: IntelliJ IDEA initializes center with common base (or empty if no base)
      centerLines = opts.hasBase ? bLines : [];
      initialStatus = "unresolved";
    }

    const centerStart = initialCenterLines.length;
    initialCenterLines.push(...centerLines);
    const centerEnd = initialCenterLines.length;

    const id = regions.length;
    if (kind === "conflict") {
      conflictRegionIds.push(id);
    }

    regions.push({
      id,
      kind,
      baseRange,
      oursRange,
      theirsRange,
      centerRange: { start: centerStart, end: centerEnd },
      baseLines: bLines,
      oursLines: oLines,
      theirsLines: tLines,
      initialStatus,
      autoApplied,
    });
  };

  if (!opts.hasBase) {
    // 2-way fallback (e.g. AA add/add conflicts with no stage :1:)
    const diffRes = diffLinesDetailed(oursSplit.lines, theirsSplit.lines, ignoreWs);
    diffTruncated = diffRes.truncated;
    const edits = diffRes.edits;
    let oPos = 0;
    let tPos = 0;
    for (const e of edits) {
      if (e.aStart > oPos || e.bStart > tPos) {
        pushRegion(
          "equal",
          { start: 0, end: 0 },
          { start: oPos, end: e.aStart },
          { start: tPos, end: e.bStart }
        );
      }
      pushRegion(
        "conflict",
        { start: 0, end: 0 },
        { start: e.aStart, end: e.aEnd },
        { start: e.bStart, end: e.bEnd }
      );
      oPos = e.aEnd;
      tPos = e.bEnd;
    }
    if (oPos < oursSplit.lines.length || tPos < theirsSplit.lines.length) {
      pushRegion(
        "equal",
        { start: 0, end: 0 },
        { start: oPos, end: oursSplit.lines.length },
        { start: tPos, end: theirsSplit.lines.length }
      );
    }
  } else {
    const leftRes = diffLinesDetailed(baseSplit.lines, oursSplit.lines, ignoreWs);
    const rightRes = diffLinesDetailed(baseSplit.lines, theirsSplit.lines, ignoreWs);
    diffTruncated = leftRes.truncated || rightRes.truncated;
    const leftEdits = leftRes.edits;
    const rightEdits = rightRes.edits;

    // Build sorted merged intervals over base lines
    interface TaggedInterval {
      start: number;
      end: number;
      side: "left" | "right";
    }
    const intervals: TaggedInterval[] = [
      ...leftEdits.map((e) => ({ start: e.aStart, end: e.aEnd, side: "left" as const })),
      ...rightEdits.map((e) => ({ start: e.aStart, end: e.aEnd, side: "right" as const })),
    ].sort((x, y) => x.start - y.start || x.end - y.end);

    interface MergedInterval {
      start: number;
      end: number;
      hasLeft: boolean;
      hasRight: boolean;
    }
    const merged: MergedInterval[] = [];
    for (const iv of intervals) {
      const prev = merged[merged.length - 1];
      // Overlap or touch at identical insertion point counts as potentially conflicting
      if (prev && (iv.start < prev.end || (iv.start === prev.end && iv.start === iv.end && prev.start === prev.end) || iv.start === prev.end)) {
        prev.end = Math.max(prev.end, iv.end);
        if (iv.side === "left") prev.hasLeft = true;
        if (iv.side === "right") prev.hasRight = true;
      } else {
        merged.push({
          start: iv.start,
          end: iv.end,
          hasLeft: iv.side === "left",
          hasRight: iv.side === "right",
        });
      }
    }

    let bPos = 0;
    for (const m of merged) {
      if (m.start > bPos) {
        const bRange = { start: bPos, end: m.start };
        const oRange = mapBaseEqualRange(oursSplit.lines.length, leftEdits, bPos, m.start);
        const tRange = mapBaseEqualRange(theirsSplit.lines.length, rightEdits, bPos, m.start);
        pushRegion("equal", bRange, oRange, tRange);
      }

      const bRange = { start: m.start, end: m.end };
      const oRange = mapBaseChangeRange(oursSplit.lines.length, leftEdits, m.start, m.end);
      const tRange = mapBaseChangeRange(theirsSplit.lines.length, rightEdits, m.start, m.end);

      let kind: MergeRegionKind;
      if (m.hasLeft && !m.hasRight) {
        kind = "ours-only";
      } else if (!m.hasLeft && m.hasRight) {
        kind = "theirs-only";
      } else {
        const oSlice = oursSplit.lines.slice(oRange.start, oRange.end);
        const tSlice = theirsSplit.lines.slice(tRange.start, tRange.end);
        kind = linesEqual(oSlice, tSlice, ignoreWs) ? "both-same" : "conflict";
      }
      pushRegion(kind, bRange, oRange, tRange);
      bPos = m.end;
    }

    if (bPos < baseSplit.lines.length) {
      const bRange = { start: bPos, end: baseSplit.lines.length };
      const oRange = mapBaseEqualRange(
        oursSplit.lines.length,
        leftEdits,
        bPos,
        baseSplit.lines.length
      );
      const tRange = mapBaseEqualRange(
        theirsSplit.lines.length,
        rightEdits,
        bPos,
        baseSplit.lines.length
      );
      pushRegion("equal", bRange, oRange, tRange);
    }
  }

  return {
    eol,
    hasTrailingNewline,
    hasBase: opts.hasBase,
    baseLines: baseSplit.lines,
    oursLines: oursSplit.lines,
    theirsLines: theirsSplit.lines,
    initialCenterLines,
    regions,
    conflictCount: conflictRegionIds.length,
    conflictRegionIds,
    diffTruncated,
  };
}

export function isRegionResolved(kind: MergeRegionKind, status: RegionStatus): boolean {
  if (kind === "equal") return true;
  return status !== "unresolved";
}

export function isConflictUnresolved(kind: MergeRegionKind, status: RegionStatus): boolean {
  return kind === "conflict" && status === "unresolved";
}

export function computeRegionReplacement(
  region: Pick<MergeRegion, "baseLines" | "oursLines" | "theirsLines">,
  action: RegionAction,
  currentCenterLines: string[]
): { lines: string[]; status: RegionStatus } {
  switch (action) {
    case "accept-ours":
      return { lines: [...region.oursLines], status: "resolved-ours" };
    case "accept-theirs":
      return { lines: [...region.theirsLines], status: "resolved-theirs" };
    case "accept-base":
      return { lines: [...region.baseLines], status: "resolved-base" };
    case "append-ours":
      return {
        lines: [...currentCenterLines, ...region.oursLines],
        status: "resolved-both-to",
      };
    case "append-theirs":
      return {
        lines: [...currentCenterLines, ...region.theirsLines],
        status: "resolved-both-ot",
      };
    case "both-ot":
      return {
        lines: [...region.oursLines, ...region.theirsLines],
        status: "resolved-both-ot",
      };
    case "both-to":
      return {
        lines: [...region.theirsLines, ...region.oursLines],
        status: "resolved-both-to",
      };
    case "ignore-ours":
    case "ignore-theirs":
      return { lines: [...currentCenterLines], status: "ignored" };
  }
}

/**
 * Parse raw Git conflict markers (standard & diff3 style), handling CRLF cleanly.
 */
export function parseConflictBlocks(text: string): ConflictBlock[] {
  const { lines } = splitLinesPreserve(text);
  const blocks: ConflictBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].startsWith("<<<<<<<")) {
      const start = i;
      const ours: string[] = [];
      const base: string[] = [];
      const theirs: string[] = [];
      let section: "ours" | "base" | "theirs" = "ours";
      let hasBase = false;
      i++;
      while (i < lines.length && !lines[i].startsWith(">>>>>>>")) {
        if (lines[i].startsWith("|||||||")) {
          section = "base";
          hasBase = true;
        } else if (lines[i].startsWith("=======")) {
          section = "theirs";
        } else if (section === "ours") {
          ours.push(lines[i]);
        } else if (section === "base") {
          base.push(lines[i]);
        } else {
          theirs.push(lines[i]);
        }
        i++;
      }
      const end = Math.min(i, lines.length - 1);
      blocks.push({
        startLine: start,
        endLine: end,
        ours: ours.join("\n"),
        base: hasBase ? base.join("\n") : null,
        theirs: theirs.join("\n"),
        raw: lines.slice(start, end + 1).join("\n"),
      });
    }
    i++;
  }
  return blocks;
}

/**
 * Scans any text (both 3-way Result and Raw mode) for remaining Git conflict marker
 * lines, including orphaned `=======`, `|||||||`, or `>>>>>>>` markers left behind
 * after partial manual deletion.
 *
 * Lines that already existed verbatim in `base`, `ours`, or `theirs` are excluded
 * to avoid false positives (e.g. Markdown `=======` headings).
 */
export function findRemainingConflictMarkers(
  text: string,
  knownSides?: { base?: string; ours?: string; theirs?: string }
): ConflictMarkerHit[] {
  if (!text) return [];
  const knownLines = new Set<string>();
  if (knownSides) {
    for (const side of [knownSides.base, knownSides.ours, knownSides.theirs]) {
      if (!side) continue;
      for (const l of splitLinesPreserve(side).lines) {
        knownLines.add(l);
      }
    }
  }

  const { lines } = splitLinesPreserve(text);
  const hits: ConflictMarkerHit[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (knownLines.has(line)) continue;

    if (/^<{7,}(?:[ \t].*)?$/.test(line)) {
      hits.push({ line: i + 1, kind: "ours", text: line });
    } else if (/^\|{7,}(?:[ \t].*)?$/.test(line)) {
      hits.push({ line: i + 1, kind: "base", text: line });
    } else if (/^={7,}$/.test(line)) {
      hits.push({ line: i + 1, kind: "sep", text: line });
    } else if (/^>{7,}(?:[ \t].*)?$/.test(line)) {
      hits.push({ line: i + 1, kind: "theirs", text: line });
    }
  }
  return hits;
}

/**
 * Detects whether the working-tree file contains manual edits outside standard
 * Git conflict markers (comparing equal regions against the 3-way model).
 */
export function hasWorkingDivergence(working: string, model: MergeModel): boolean {
  if (!working) return false;
  const blocks = parseConflictBlocks(working);
  const { lines: wLines } = splitLinesPreserve(working);
  if (blocks.length === 0) {
    // Working file has no markers at all — check if it matches ours/theirs/initial
    const sameAs = (target: string[]) =>
      wLines.length === target.length && wLines.every((l, idx) => l === target[idx]);
    return !(
      sameAs(model.initialCenterLines) ||
      sameAs(model.oursLines) ||
      sameAs(model.theirsLines) ||
      (model.hasBase && sameAs(model.baseLines))
    );
  }

  // Verify that lines outside conflict markers actually exist in base/ours/theirs
  // (avoids false positives when Git places boundary lines slightly differently).
  const knownLines = new Set<string>([
    ...model.baseLines,
    ...model.oursLines,
    ...model.theirsLines,
  ]);

  let cursor = 0;
  for (const blk of blocks) {
    for (let i = cursor; i < blk.startLine; i++) {
      if (wLines[i].trim() !== "" && !knownLines.has(wLines[i])) return true;
    }
    cursor = blk.endLine + 1;
  }
  for (let i = cursor; i < wLines.length; i++) {
    if (wLines[i].trim() !== "" && !knownLines.has(wLines[i])) return true;
  }
  return false;
}

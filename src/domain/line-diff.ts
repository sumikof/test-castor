// Line diff for the Diff tab and the edit page's reference pane (I-08/I-15): which lines of the current
// spec and the latest observation differ, and inside a changed line pair which part changed. Pure.

/** A run of one line's text; `changed` marks the part that differs from the paired line. */
export interface LineSegment {
  text: string;
  changed: boolean;
}

export type DiffRow =
  | { kind: 'ctx'; text: string }
  | { kind: 'del' | 'add'; text: string; segments: Array<LineSegment> };

/** A changed middle covering more than this share of the line is not emphasised (the whole line changed). */
const MAX_EMPHASIS_SHARE = 0.8;

/** A multi-line text as its lines (a trailing newline does not add an empty line). */
export function splitLines(text: string): Array<string> {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  if (lines.length > 1 && lines.at(-1) === '') {
    lines.pop();
  }
  return lines;
}

/**
 * The part of `line` that differs from `other`: the common prefix and suffix (by code point) stay
 * plain, the middle is `changed`. No emphasis when the lines share (almost) nothing.
 */
export function inlineSegments(line: string, other: string): Array<LineSegment> {
  const a = Array.from(line);
  const b = Array.from(other);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }
  const middle = a.length - prefix - suffix;
  if (middle === 0 || middle / a.length > MAX_EMPHASIS_SHARE) {
    return [{ text: line, changed: false }];
  }
  const segments: Array<LineSegment> = [];
  const push = (text: string, changed: boolean) => {
    if (text !== '') {
      segments.push({ text, changed });
    }
  };
  push(a.slice(0, prefix).join(''), false);
  push(a.slice(prefix, a.length - suffix).join(''), true);
  push(a.slice(a.length - suffix).join(''), false);
  return segments;
}

const plain = (text: string): Array<LineSegment> => [{ text, changed: false }];

/**
 * The LCS table of a diff's middle is (n+1)×(m+1) cells; above this many the middle is shown as all
 * removed then all added instead (I-26). 250k cells is a 1 MB typed array and a few ms. A 10,000-character
 * field has up to ~5,000 lines, whose full table (25M cells) took ~1 s and 100+ MB of a Worker's 128 MB.
 */
const MAX_LCS_CELLS = 250_000;

/** One step of an edit script: kept ('ctx'), only in before ('del'), only in after ('add'). */
type Op = DiffRow['kind'];

/**
 * Longest-common-subsequence edit script of two (already trimmed) line lists. The table holds the LCS
 * lengths of the suffixes in one flat typed array; the walk prefers deletions on ties (- before +).
 */
function lcsOps(before: ReadonlyArray<string>, after: ReadonlyArray<string>): Array<Op> {
  const n = before.length;
  const m = after.length;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        before[i] === after[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  const ops: Array<Op> = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) {
      ops.push('ctx');
      i++;
      j++;
    } else if (j >= m || (i < n && (table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0))) {
      ops.push('del');
      i++;
    } else {
      ops.push('add');
      j++;
    }
  }
  return ops;
}

/**
 * The edit script of two line lists. The common prefix and suffix are always context; the middle is
 * aligned by LCS while its table stays within `MAX_LCS_CELLS`, else (a large, mostly different text) it
 * is all removed then all added: linear time and memory whatever the input (I-26).
 */
function editScript(before: ReadonlyArray<string>, after: ReadonlyArray<string>): Array<Op> {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++;
  }
  const midBefore = before.slice(prefix, before.length - suffix);
  const midAfter = after.slice(prefix, after.length - suffix);
  const middle: Array<Op> =
    (midBefore.length + 1) * (midAfter.length + 1) <= MAX_LCS_CELLS
      ? lcsOps(midBefore, midAfter)
      : [...midBefore.map((): Op => 'del'), ...midAfter.map((): Op => 'add')];
  const ctx = (count: number): Array<Op> => Array.from({ length: count }, (): Op => 'ctx');
  return [...ctx(prefix), ...middle, ...ctx(suffix)];
}

/**
 * Rows of a line diff from `before` (current spec) to `after` (observation): unchanged lines as
 * context; in each changed block the k-th deleted and the k-th added line are a pair, shown one after
 * the other (- then +, as docs/design/juice/c2-drift.html does), with their differing middles emphasised.
 * Bounded in time and memory (`editScript`).
 */
export function lineDiff(before: ReadonlyArray<string>, after: ReadonlyArray<string>): Array<DiffRow> {
  const rows: Array<DiffRow> = [];
  let dels: Array<string> = [];
  let adds: Array<string> = [];
  const flush = () => {
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      const del = dels[k];
      const add = adds[k];
      if (del !== undefined) {
        rows.push({ kind: 'del', text: del, segments: add === undefined ? plain(del) : inlineSegments(del, add) });
      }
      if (add !== undefined) {
        rows.push({ kind: 'add', text: add, segments: del === undefined ? plain(add) : inlineSegments(add, del) });
      }
    }
    dels = [];
    adds = [];
  };
  let i = 0;
  let j = 0;
  for (const op of editScript(before, after)) {
    if (op === 'ctx') {
      flush();
      rows.push({ kind: 'ctx', text: before[i] ?? '' });
      i++;
      j++;
    } else if (op === 'del') {
      dels.push(before[i] ?? '');
      i++;
    } else {
      adds.push(after[j] ?? '');
      j++;
    }
  }
  flush();
  return rows;
}

export interface DiffStat {
  dels: number;
  adds: number;
}

/** Deleted and added line counts of a diff (`-n / +m`). */
export function diffStat(rows: ReadonlyArray<DiffRow>): DiffStat {
  let dels = 0;
  let adds = 0;
  for (const row of rows) {
    if (row.kind === 'del') {
      dels++;
    } else if (row.kind === 'add') {
      adds++;
    }
  }
  return { dels, adds };
}

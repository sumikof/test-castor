// The compared fields of a scenario (current spec vs latest observation) as lines, for the Diff tab and
// the edit page's reference pane (I-08/I-15). Pure: shared by components and unit tests.
import type { Scenario } from '../domain/diff';
import { lineDiff, splitLines } from '../domain/line-diff';
import type { DiffRow } from '../domain/line-diff';
import type { FieldChange, ParamRow } from '../domain/testcase-rules';
import { valueText } from './format';

/** The fields the Diff compares, in display order. */
export const SCENARIO_FIELDS = ['given', 'when', 'then', 'parameters'] as const;
export type ScenarioField = (typeof SCENARIO_FIELDS)[number];

/** A structured diff (`structuredDiff`): the changed fields only. */
export type ScenarioChanges = Partial<Record<ScenarioField, FieldChange>>;

/** Field names as the 基本情報 tab spells them (Given / When / Then / パラメータ). */
export const SCENARIO_FIELD_LABEL: Record<ScenarioField, string> = {
  given: 'Given',
  when: 'When',
  then: 'Then',
  parameters: 'パラメータ',
};

/** One parameter row as one line: `[name] 入力: {json} | 期待値: text`. */
export function paramLine(row: ParamRow): string {
  const name = row.name ? `[${row.name}] ` : '';
  return `${name}入力: ${valueText(row.inputs)} | 期待値: ${valueText(row.expected)}`;
}

/** A field's value as lines (steps split at newlines, parameters one row per line; none: no lines). */
export function scenarioLines(scenario: Scenario, field: ScenarioField): Array<string> {
  if (field === 'parameters') {
    return (scenario.parameters ?? []).map(paramLine);
  }
  return splitLines(scenario[field]);
}

/** The line diff of one field from the current spec to the observation. */
export function fieldDiff(current: Scenario, observed: Scenario, field: ScenarioField): Array<DiffRow> {
  return lineDiff(scenarioLines(current, field), scenarioLines(observed, field));
}

/** Labels of the fields a structured diff marks as changed, in display order. */
export function changedFieldLabels(diff: ScenarioChanges): Array<string> {
  return SCENARIO_FIELDS.flatMap((field) => (diff[field] === undefined ? [] : [SCENARIO_FIELD_LABEL[field]]));
}

/** A fingerprint as shown (first 8 characters; the full value goes into `title`). */
export const shortFingerprint = (fp: string | null): string => (fp === null ? '—' : fp.slice(0, 8));

/** A run of unchanged lines left out between the shown rows of a field's diff (「… n 行は変更なし」). */
interface DiffGap {
  kind: 'gap';
  count: number;
}

/** The rows of a field cut off by the row cap: how many, and how many of them are deleted / added lines. */
export interface DiffRest {
  rows: number;
  dels: number;
  adds: number;
}

export interface DiffWindow {
  items: Array<DiffRow | DiffGap>;
  /** null when every row is shown or collapsed into a gap. */
  rest: DiffRest | null;
}

/** Unchanged lines kept around each change (like `diff -U3`). */
const DIFF_CONTEXT_LINES = 3;
/**
 * Rows shown per field (I-36): a field may hold ~5,000 lines (10,000 characters), and drawing every
 * row of three such fields made the Diff tab 5.9 MB of HTML and 120k DOM nodes. The full texts stay
 * on the 基本情報 / Gherkin tabs and in the edit form.
 */
export const DIFF_MAX_ROWS = 200;

/**
 * What of a field's line diff is drawn (I-36): every changed row with `context` unchanged lines around
 * it, a longer unchanged run collapsed into a gap (a gap of one line is shown instead), then at most
 * `maxRows` rows; the rows after that are counted in `rest`. A field without changes shows its first
 * `maxRows` lines (no gaps: there is nothing to centre on). Linear in the rows.
 * A deleted / added line pair is never split by the cap (it may draw one row more).
 */
export function diffWindow(
  rows: ReadonlyArray<DiffRow>,
  { context = DIFF_CONTEXT_LINES, maxRows = DIFF_MAX_ROWS }: { context?: number; maxRows?: number } = {},
): DiffWindow {
  const n = rows.length;
  // keep[i]: row i is a change or within `context` rows of one.
  const keep = new Uint8Array(n);
  let changes = 0;
  for (let i = 0; i < n; i++) {
    if (rows[i]?.kind !== 'ctx') {
      changes++;
      for (let k = Math.max(0, i - context); k <= Math.min(n - 1, i + context); k++) {
        keep[k] = 1;
      }
    }
  }
  if (changes === 0) {
    keep.fill(1);
  }
  const items: Array<DiffRow | DiffGap> = [];
  let shown = 0;
  let i = 0;
  while (i < n) {
    // At the cap; a changed line pair (- then +) is not split, so the cap may be passed by one row.
    if (shown >= maxRows && !(rows[i]?.kind === 'add' && rows[i - 1]?.kind === 'del')) {
      break;
    }
    if (keep[i]) {
      const row = rows[i];
      if (row) {
        items.push(row);
      }
      shown++;
      i++;
      continue;
    }
    let end = i;
    while (end < n && !keep[end]) {
      end++;
    }
    const count = end - i;
    if (count === 1) {
      const row = rows[i];
      if (row) {
        items.push(row);
      }
      shown++;
    } else {
      items.push({ kind: 'gap', count });
    }
    i = end;
  }
  if (i >= n) {
    return { items, rest: null };
  }
  let dels = 0;
  let adds = 0;
  for (let k = i; k < n; k++) {
    const kind = rows[k]?.kind;
    if (kind === 'del') {
      dels++;
    } else if (kind === 'add') {
      adds++;
    }
  }
  return { items, rest: { rows: n - i, dels, adds } };
}

/** The tag of an unchanged field and the wording of collapsed unchanged lines (Diff tab and reference pane alike). */
export const UNCHANGED_LABEL = '変更なし';

/** A collapsed run of unchanged lines: 「n 行は変更なし」. */
export const collapsedLinesText = (count: number): string => `${count} 行は${UNCHANGED_LABEL}`;

/** The 「残り n 行は省略」 note of a cut field (both counts when there are changes among them). */
export function diffRestText(rest: DiffRest): string {
  return rest.dels + rest.adds > 0
    ? `残り ${rest.rows} 行（差分 -${rest.dels} / +${rest.adds}）は省略しています`
    : `残り ${rest.rows} 行（${UNCHANGED_LABEL}）は省略しています`;
}

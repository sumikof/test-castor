// I-36: the drawn rows of a field's line diff (src/ui/scenario-lines.ts `diffWindow`), the warnings of
// an approval confirmation (src/ui/status-change.ts) and the edit form's refill from an observation
// (src/ui/testcase-form.ts).
import { describe, expect, it } from 'vitest';
import { lineDiff } from '../../src/domain/line-diff';
import type { DiffRow } from '../../src/domain/line-diff';
import { formatConfidence } from '../../src/ui/format';
import { approvalFlags } from '../../src/domain/testcase-rules';
import { bulkResultFlash } from '../../src/ui/flash';
import {
  DIFF_MAX_ROWS,
  UNCHANGED_LABEL,
  collapsedLinesText,
  diffRestText,
  diffWindow,
  fieldDiff,
} from '../../src/ui/scenario-lines';
import { approvalWarnings } from '../../src/ui/status-change';
import { toFormValues, withObservedScenario } from '../../src/ui/testcase-form';

const lines = (n: number, prefix = 'line') => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`);
const kinds = (items: ReadonlyArray<DiffRow | { kind: 'gap'; count: number }>) =>
  items.map((item) => (item.kind === 'gap' ? `gap${item.count}` : item.kind)).join(' ');

describe('diffWindow (I-36)', () => {
  it('a short diff is drawn whole', () => {
    const rows = lineDiff(['a', 'b', 'c'], ['a', 'B', 'c']);
    expect(diffWindow(rows)).toEqual({ items: rows, rest: null });
  });

  it('collapses unchanged runs beyond 3 lines of context around each change', () => {
    const before = lines(20);
    const after = [...before];
    after[9] = 'changed 10';
    const { items, rest } = diffWindow(lineDiff(before, after));
    // 9 unchanged before the change: 6 collapsed + 3 context; 10 after: 3 context + 7 collapsed.
    expect(kinds(items)).toBe('gap6 ctx ctx ctx del add ctx ctx ctx gap7');
    expect(rest).toBeNull();
  });

  it('a run of one hidden line is shown instead of a 1-line gap', () => {
    const before = lines(15);
    const after = [...before];
    after[0] = 'x';
    after[8] = 'y';
    // Between the changes (rows 2..8: 7 unchanged): 3 + 3 context and 1 hidden line → shown.
    const { items } = diffWindow(lineDiff(before, after));
    expect(items.some((item) => item.kind === 'gap' && item.count === 1)).toBe(false);
    expect(kinds(items).startsWith('del add ctx ctx ctx ctx ctx ctx ctx del add')).toBe(true);
  });

  it('a field without changes shows its first lines (no gaps)', () => {
    const rows = lines(10).map((text): DiffRow => ({ kind: 'ctx', text }));
    expect(diffWindow(rows).items).toHaveLength(10);
    const long = lines(DIFF_MAX_ROWS + 50).map((text): DiffRow => ({ kind: 'ctx', text }));
    const cut = diffWindow(long);
    expect(cut.items).toHaveLength(DIFF_MAX_ROWS);
    expect(cut.rest).toEqual({ rows: 50, dels: 0, adds: 0 });
    expect(diffRestText(cut.rest!)).toBe('残り 50 行（変更なし）は省略しています');
  });

  it('caps the drawn rows of a maximum-length field and counts the rest (5,000 lines replaced)', () => {
    // 10,000 characters of one-character lines, entirely different: 5,000 deleted + 5,000 added rows.
    const before = Array.from({ length: 5000 }, () => 'a');
    const after = Array.from({ length: 5000 }, () => 'b');
    const rows = lineDiff(before, after);
    expect(rows).toHaveLength(10_000);
    const { items, rest } = diffWindow(rows);
    expect(items).toHaveLength(DIFF_MAX_ROWS);
    expect(rest).toEqual({ rows: 10_000 - DIFF_MAX_ROWS, dels: 5000 - 100, adds: 5000 - 100 });
    expect(diffRestText(rest!)).toBe('残り 9800 行（差分 -4900 / +4900）は省略しています');
  });

  it('a large text with a small change draws only the change and its context', () => {
    const before = lines(5000);
    const after = [...before];
    after[2500] = 'changed';
    const { items, rest } = diffWindow(
      fieldDiff(
        { given: before.join('\n'), when: '', then: '', parameters: null },
        { given: after.join('\n'), when: '', then: '', parameters: null },
        'given',
      ),
    );
    expect(kinds(items)).toBe('gap2497 ctx ctx ctx del add ctx ctx ctx gap2496');
    expect(rest).toBeNull();
  });

  it('gaps do not count towards the row cap', () => {
    // 300 isolated changes, 10 unchanged lines apart: every gap is between drawn rows.
    const before = lines(3300);
    const after = before.map((line, i) => (i % 11 === 5 ? `${line} changed` : line));
    const { items, rest } = diffWindow(lineDiff(before, after));
    const drawn = items.filter((item) => item.kind !== 'gap').length;
    // The cap does not split a - / + pair: one row more at most, and the rest holds whole pairs.
    expect(drawn).toBeGreaterThanOrEqual(DIFF_MAX_ROWS);
    expect(drawn).toBeLessThanOrEqual(DIFF_MAX_ROWS + 1);
    expect(items.at(-1)?.kind).not.toBe('del');
    expect(rest).not.toBeNull();
    expect(rest!.dels).toBe(rest!.adds);
  });
});

describe('approvalWarnings (I-28, I-36)', () => {
  it('an approval warns about an open drift and about a stale case, drift first', () => {
    expect(approvalWarnings({ drift: false, isStale: false }, 'approved')).toEqual([]);
    expect(approvalWarnings({ drift: true, isStale: false }, 'approved')).toEqual(['drift']);
    expect(approvalWarnings({ drift: false, isStale: true }, 'approved')).toEqual(['stale']);
    expect(approvalWarnings({ drift: true, isStale: true }, 'approved')).toEqual(['drift', 'stale']);
  });

  it('other status changes have no approval warning', () => {
    expect(approvalWarnings({ drift: true, isStale: true }, 'archived')).toEqual([]);
    expect(approvalWarnings({ drift: true, isStale: true }, 'draft')).toEqual([]);
  });
});

describe('withObservedScenario (I-08, I-36)', () => {
  it('takes Given / When / Then / parameters from the observation and keeps the other fields', () => {
    const values = {
      ...toFormValues({
        title: 'T',
        target: 'POST /x',
        category: 'normal',
        given: 'g',
        when: 'w',
        then: 't',
        parameters: null,
        metadata: { tags: ['a'] },
        status: 'draft',
        confidence: null,
      }),
      title: 'edited title',
    };
    const refilled = withObservedScenario(values, {
      given: 'g2',
      when: 'w2',
      then: 't2',
      parameters: [{ name: 'p', inputs: { a: 1 }, expected: 'ok' }],
    });
    expect(refilled).toEqual({
      ...values,
      given: 'g2',
      when: 'w2',
      then: 't2',
      parameters: [{ name: 'p', inputs: '{"a":1}', expected: 'ok' }],
    });
    expect(refilled.title).toBe('edited title');
  });
});

describe('formatConfidence', () => {
  it('a whole percentage, clamped, without float artefacts', () => {
    expect(formatConfidence(0.8700000000000001)).toBe('87%');
    expect(formatConfidence(0.9)).toBe('90%');
    expect(formatConfidence(0)).toBe('0%');
    expect(formatConfidence(1.2)).toBe('100%');
    expect(formatConfidence(-0.1)).toBe('0%');
  });
});

describe('C5 review safety (I-41, I-43)', () => {
  it('approvalFlags is the one rule of the single warnings and the bulk exclusion (drift first)', () => {
    expect(approvalFlags({ drift: false, isStale: false })).toEqual([]);
    expect(approvalFlags({ drift: true, isStale: true })).toEqual(['drift', 'stale']);
    expect(approvalWarnings({ drift: true, isStale: true }, 'approved')).toEqual(
      approvalFlags({ drift: true, isStale: true }),
    );
  });

  it('the bulk result toast names the stale / drift drafts left out; without them the legacy texts stay', () => {
    expect(bulkResultFlash('approve', 2, 0, 0).text).toBe('2件のテストケースを承認しました');
    expect(bulkResultFlash('approve', 2, 1, 0).text).toBe('2件を承認しました（1件はスキップ）');
    expect(bulkResultFlash('approve', 12, 0, 0, 3).text).toBe('12件を承認しました（stale / drift の 3件は除外）');
    expect(bulkResultFlash('approve', 12, 1, 0, 3).text).toBe(
      '12件を承認しました（stale / drift の 3件は除外、1件はスキップ）',
    );
    // Errors keep their warning text.
    expect(bulkResultFlash('approve', 1, 0, 2, 3)).toEqual({
      kind: 'warn',
      text: '1件を承認しました（2件でエラー発生）',
    });
  });

  it('collapsed unchanged lines read the same on the Diff tab and in the reference pane', () => {
    expect(UNCHANGED_LABEL).toBe('変更なし');
    expect(collapsedLinesText(7)).toBe('7 行は変更なし');
  });
});

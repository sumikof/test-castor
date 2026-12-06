// The Diff tab's line diff (src/domain/line-diff.ts), the scenario lines it compares
// (src/ui/scenario-lines.ts) and the detail header's primary action per state (src/ui/primary-action.ts).
import { describe, expect, it } from 'vitest';
import { diffStat, inlineSegments, lineDiff, splitLines } from '../../src/domain/line-diff';
import { primaryActionOf } from '../../src/ui/primary-action';
import { changedFieldLabels, fieldDiff, paramLine, scenarioLines, shortFingerprint } from '../../src/ui/scenario-lines';
import { isDraftReview } from '../../src/ui/testcase-list';

describe('splitLines', () => {
  it('splits at newlines (CRLF too) and ignores one trailing newline', () => {
    expect(splitLines('a\nb')).toEqual(['a', 'b']);
    expect(splitLines('a\r\nb\n')).toEqual(['a', 'b']);
    expect(splitLines('')).toEqual(['']);
  });
});

describe('inlineSegments', () => {
  it('emphasises only the differing middle of a line pair', () => {
    expect(inlineSegments('コードが ALREADY_REFUNDED である', 'コードが PAYMENT_ALREADY_REFUNDED である')).toEqual([
      { text: 'コードが ALREADY_REFUNDED である', changed: false },
    ]);
    expect(inlineSegments('コードが PAYMENT_ALREADY_REFUNDED である', 'コードが ALREADY_REFUNDED である')).toEqual([
      { text: 'コードが ', changed: false },
      { text: 'PAYMENT_', changed: true },
      { text: 'ALREADY_REFUNDED である', changed: false },
    ]);
  });

  it('a replaced word in the middle', () => {
    expect(inlineSegments('status 409 returned', 'status 422 returned')).toEqual([
      { text: 'status 4', changed: false },
      { text: '09', changed: true },
      { text: ' returned', changed: false },
    ]);
  });

  it('no emphasis when the lines share (almost) nothing', () => {
    expect(inlineSegments('abcdef', 'uvwxyz')).toEqual([{ text: 'abcdef', changed: false }]);
  });
});

describe('lineDiff', () => {
  it('unchanged lines are context; a changed line is a - / + pair', () => {
    const rows = lineDiff(['a', 'b old', 'c'], ['a', 'b new', 'c']);
    expect(rows.map((r) => [r.kind, r.text])).toEqual([
      ['ctx', 'a'],
      ['del', 'b old'],
      ['add', 'b new'],
      ['ctx', 'c'],
    ]);
    expect(diffStat(rows)).toEqual({ dels: 1, adds: 1 });
  });

  it('pairs of a block alternate (- + - +), extra lines follow', () => {
    const rows = lineDiff(['x1', 'x2'], ['y1', 'y2', 'y3']);
    expect(rows.map((r) => r.kind)).toEqual(['del', 'add', 'del', 'add', 'add']);
  });

  it('inserted and removed lines keep the rest as context', () => {
    expect(lineDiff(['a', 'c'], ['a', 'b', 'c']).map((r) => [r.kind, r.text])).toEqual([
      ['ctx', 'a'],
      ['add', 'b'],
      ['ctx', 'c'],
    ]);
    expect(lineDiff(['a', 'b', 'c'], ['a', 'c']).map((r) => r.kind)).toEqual(['ctx', 'del', 'ctx']);
    expect(lineDiff([], [])).toEqual([]);
  });

  it('the common prefix and suffix stay context around a changed middle', () => {
    expect(lineDiff(['p', 'a', 'b', 's'], ['p', 'x', 's']).map((r) => [r.kind, r.text])).toEqual([
      ['ctx', 'p'],
      ['del', 'a'],
      ['add', 'x'],
      ['del', 'b'],
      ['ctx', 's'],
    ]);
  });

  // I-26: a field holds at most 10,000 characters (LIMITS.gwt), i.e. up to ~5,000 short lines.
  const manyLines = (count: number, tag: string) => Array.from({ length: count }, (_, k) => `${tag}${k}`);

  it('max-length fields that differ entirely finish fast (all removed, then all added)', () => {
    const before = manyLines(5000, 'a'); // "a0".."a4999": ~24,000 chars, beyond the field limit
    const after = manyLines(5000, 'b');
    const started = performance.now();
    const rows = lineDiff(before, after);
    const elapsed = performance.now() - started;
    expect(diffStat(rows)).toEqual({ dels: 5000, adds: 5000 });
    expect(rows).toHaveLength(10_000);
    expect(elapsed).toBeLessThan(50);
  });

  it('a 10,000-character field of 5,000 one-character lines against a different one finishes fast', () => {
    const before = Array.from({ length: 5000 }, (_, k) => (k % 2 === 0 ? 'x' : 'y'));
    const after = Array.from({ length: 5000 }, (_, k) => (k % 2 === 0 ? 'y' : 'z'));
    const started = performance.now();
    const rows = lineDiff(before, after);
    expect(performance.now() - started).toBeLessThan(50);
    // Every line of both sides appears once, in order.
    expect(rows.filter((r) => r.kind !== 'add').map((r) => r.text)).toEqual(before);
    expect(rows.filter((r) => r.kind !== 'del').map((r) => r.text)).toEqual(after);
  });

  it('a large text with a small change keeps the shared lines as context (prefix / suffix trimming)', () => {
    const before = manyLines(5000, 'l');
    const after = [...before];
    after[2500] = 'changed';
    const started = performance.now();
    const rows = lineDiff(before, after);
    expect(performance.now() - started).toBeLessThan(50);
    expect(diffStat(rows)).toEqual({ dels: 1, adds: 1 });
    expect(rows.filter((r) => r.kind === 'ctx')).toHaveLength(4999);
  });

  it('a middle within the cell limit is still aligned by LCS', () => {
    const before = manyLines(400, 'k');
    const after = [...before.slice(0, 100), 'new', ...before.slice(100, 399)];
    after[0] = 'first';
    after[after.length - 1] = 'last';
    const rows = lineDiff(before, after);
    // first / last differ (no prefix or suffix to trim), the 400×400 middle is aligned line by line.
    expect(diffStat(rows)).toEqual({ dels: 3, adds: 3 });
  });
});

describe('scenario lines', () => {
  const current = { given: 'g1\ng2', when: 'w', then: 'code ALREADY', parameters: null };
  const observed = {
    given: 'g1\ng2',
    when: 'w',
    then: 'code PAYMENT_ALREADY',
    parameters: [{ name: 'full', inputs: { amount: 5000 }, expected: '409' }],
  };

  it('steps split at newlines, parameters one row per line, none: no lines', () => {
    expect(scenarioLines(current, 'given')).toEqual(['g1', 'g2']);
    expect(scenarioLines(current, 'parameters')).toEqual([]);
    expect(scenarioLines(observed, 'parameters')).toEqual(['[full] 入力: {"amount":5000} | 期待値: 409']);
    expect(paramLine({ inputs: 'raw', expected: 1 })).toBe('入力: raw | 期待値: 1');
  });

  it('fieldDiff compares one field from the current spec to the observation', () => {
    expect(fieldDiff(current, observed, 'given').every((r) => r.kind === 'ctx')).toBe(true);
    expect(diffStat(fieldDiff(current, observed, 'then'))).toEqual({ dels: 1, adds: 1 });
    expect(diffStat(fieldDiff(current, observed, 'parameters'))).toEqual({ dels: 0, adds: 1 });
  });

  it('changed field labels in display order; short fingerprints', () => {
    expect(changedFieldLabels({ parameters: { before: null, after: [] }, then: { before: 'a', after: 'b' } })).toEqual([
      'Then',
      'パラメータ',
    ]);
    expect(changedFieldLabels({})).toEqual([]);
    expect(shortFingerprint('0123456789abcdef')).toBe('01234567');
    expect(shortFingerprint(null)).toBe('—');
  });
});

describe('primaryActionOf (I-22)', () => {
  const tc = (
    status: 'draft' | 'approved' | 'archived',
    flags: { isStale?: boolean; drift?: boolean; unobserved?: boolean } = {},
  ) => ({
    status,
    isStale: flags.isStale ?? false,
    drift: flags.drift ?? false,
    unobserved: flags.unobserved ?? false,
  });

  it('one primary per state: archived → restore, stale → archive, drift → review-diff, draft → approve-next, approved → edit', () => {
    expect(primaryActionOf(tc('archived', { isStale: true, drift: true }), null)).toBe('restore');
    expect(primaryActionOf(tc('draft', { isStale: true }), null)).toBe('archive');
    expect(primaryActionOf(tc('approved', { isStale: true, drift: true }), null)).toBe('archive');
    expect(primaryActionOf(tc('approved', { drift: true }), null)).toBe('review-diff');
    expect(primaryActionOf(tc('draft', { drift: true }), null)).toBe('review-diff');
    expect(primaryActionOf(tc('draft'), null)).toBe('approve-next');
    expect(primaryActionOf(tc('approved'), null)).toBe('edit');
  });

  it('on the Diff tab a drift has no header primary (the decision card holds it)', () => {
    expect(primaryActionOf(tc('approved', { drift: true }), 'diff')).toBeNull();
    expect(primaryActionOf(tc('approved'), 'diff')).toBe('edit');
  });

  it('I-28: a draft with a drift leads to the Diff, never to approval', () => {
    expect(primaryActionOf(tc('draft', { drift: true }), null)).toBe('review-diff');
    expect(primaryActionOf(tc('draft', { drift: true }), null, true)).toBe('review-diff');
    expect(primaryActionOf(tc('draft', { drift: true, isStale: true }), null, true)).toBe('review-diff');
  });

  it('I-38: an approved case that is 観測なし leads to アーカイブ like stale (a drift too)', () => {
    expect(primaryActionOf(tc('approved', { unobserved: true }), null)).toBe('archive');
    expect(primaryActionOf(tc('approved', { unobserved: true }), null, true)).toBe('archive');
    expect(primaryActionOf(tc('approved', { unobserved: true, drift: true }), null)).toBe('archive');
    expect(primaryActionOf(tc('approved', { unobserved: true }), 'diff')).toBe('archive');
    expect(primaryActionOf(tc('archived', { unobserved: true }), null)).toBe('restore');
    // Without the flag (callers that do not know the trace) nothing changes.
    expect(primaryActionOf({ status: 'approved', isStale: false, drift: false }, null)).toBe('edit');
  });

  it('I-43: in a draft review queue a stale draft leads to Identity を確認 (neither アーカイブ nor 承認 as the Enter default)', () => {
    expect(primaryActionOf(tc('draft', { isStale: true }), null, true)).toBe('review-identity');
    expect(primaryActionOf(tc('draft', { isStale: true }), 'basic-info', true)).toBe('review-identity');
    // On the Identity tab itself no header primary (approve and archive stay in the subordinate group).
    expect(primaryActionOf(tc('draft', { isStale: true }), 'identities', true)).toBeNull();
    // A drift wins (its Diff first), as before.
    expect(primaryActionOf(tc('draft', { isStale: true, drift: true }), null, true)).toBe('review-diff');
    expect(primaryActionOf(tc('draft'), null, true)).toBe('approve-next');
    // Outside the queue, and for cases that are not drafts, stale still recommends アーカイブ.
    expect(primaryActionOf(tc('draft', { isStale: true }), null, false)).toBe('archive');
    expect(primaryActionOf(tc('approved', { isStale: true }), null, true)).toBe('archive');
    expect(primaryActionOf(tc('archived', { isStale: true }), null, true)).toBe('restore');
  });
});

describe('isDraftReview (I-28)', () => {
  it('a list context filtered to drafts is a review queue, unless narrowed to stale cases', () => {
    expect(isDraftReview('status=draft')).toBe(true);
    expect(isDraftReview('status=draft&drift=true')).toBe(true);
    expect(isDraftReview('status=draft&is_stale=true')).toBe(false);
    expect(isDraftReview('is_stale=true&archived=false')).toBe(false);
    expect(isDraftReview('status=approved')).toBe(false);
    expect(isDraftReview('')).toBe(false);
  });
});

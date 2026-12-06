// S-08 list query and the detail pages' list context (`?from=`), review-queue helpers, status texts.
import { describe, expect, it } from 'vitest';
import { statusChangeSpec } from '../../src/ui/status-change';
import {
  ATTENTION_FILTERS,
  filterChips,
  filterSummary,
  listContext,
  listUrl,
  listUrlFromContext,
  parseListContext,
  parseListQuery,
  rowReasons,
  selectionRange,
  withContext,
  withoutFilter,
} from '../../src/ui/testcase-list';

const query = (qs: string) => {
  const params = new URLSearchParams(qs);
  return parseListQuery((key) => params.get(key) ?? undefined);
};

describe('list query', () => {
  it('parses q next to target (trimmed, empty dropped) and keeps it in the URL pairs', () => {
    expect(query('q=%20返金%20&target=Pay').filters).toEqual({ q: '返金', target: 'Pay' });
    expect(query('q=%20%20').filters).toEqual({});
    expect(listContext(query('q=返金&status=draft&limit=50'))).toBe('status=draft&q=%E8%BF%94%E9%87%91&limit=50');
  });

  it('parses the page-only sort (I-45): kept in list URLs, left out of the detail context with its cursor', () => {
    expect(query('sort=confidence').sort).toBe('confidence');
    expect(query('sort=last_seen&status=draft').sort).toBe('last_seen');
    expect(query('sort=bogus').sort).toBeUndefined();
    expect(query('').sort).toBeUndefined();
    expect(listUrl('p', query('status=draft&sort=last_seen&cursor=abc'))).toBe(
      '/projects/p/testcases?status=draft&sort=last_seen&cursor=abc',
    );
    expect(listContext(query('status=draft&sort=last_seen&cursor=abc'))).toBe('status=draft');
    expect(listContext(query('status=draft&cursor=abc'))).toBe('status=draft&cursor=abc');
  });
});

describe('list context (?from=)', () => {
  it('normalises: unknown keys and values are dropped, the order is canonical', () => {
    expect(listContext(parseListContext('evil=1&ownership=machine&status=draft&status=bogus'))).toBe(
      'status=draft&ownership=machine',
    );
    expect(listContext(parseListContext(undefined))).toBe('');
    expect(listContext(parseListContext('https://evil.example/'))).toBe('');
  });

  it('leaves URLs unchanged for the unfiltered list, else appends one encoded from', () => {
    expect(withContext('/projects/p/testcases/t', '')).toBe('/projects/p/testcases/t');
    expect(withContext('/projects/p/testcases/t', 'status=draft&cursor=a')).toBe(
      '/projects/p/testcases/t?from=status%3Ddraft%26cursor%3Da',
    );
    expect(withContext('/projects/p/testcases/t?tab=diff', 'status=draft')).toBe(
      '/projects/p/testcases/t?tab=diff&from=status%3Ddraft',
    );
    expect(listUrlFromContext('p', 'status=draft')).toBe('/projects/p/testcases?status=draft');
    expect(listUrlFromContext('p', '')).toBe('/projects/p/testcases');
  });

  it('summarises the filters for the queue bar', () => {
    expect(filterSummary({})).toBe('すべて');
    expect(filterSummary({ status: 'draft', ownership: 'machine', q: '返金' })).toBe('draft · machine · 「返金」');
  });
});

describe('status change texts', () => {
  it('names the actual origin of a machine-owned case (エージェント when unknown)', () => {
    expect(statusChangeSpec('draft', 'approved', 'machine', 'ux-agent').notes).toContain(
      '以後 ux-agent による自動更新が停止します',
    );
    expect(statusChangeSpec('draft', 'approved', 'machine', null).notes).toContain(
      '以後 エージェント による自動更新が停止します',
    );
    expect(statusChangeSpec('draft', 'approved', 'human', 'ux-agent').notes).toEqual([
      'ステータスが draft から approved になります',
    ]);
  });
});

describe('filter bar (C3, I-31)', () => {
  it('reads the status select 「archived を除く」 (status=active) as archived=false, the attention links spelling', () => {
    expect(query('status=active').filters).toEqual({ archived: false });
    expect(listUrl('p', query('status=active&drift=true'))).toBe('/projects/p/testcases?drift=true&archived=false');
    // A real status wins, as before.
    expect(query('status=draft&archived=false').filters).toEqual({ status: 'draft' });
  });

  it('parses the page-only 観測なし filter (I-30) and links to it', () => {
    expect(query('unobserved=true').filters).toEqual({ unobserved: true });
    expect(query('unobserved=1').filters).toEqual({});
    expect(listUrl('p', { filters: ATTENTION_FILTERS.unobserved })).toBe('/projects/p/testcases?unobserved=true');
    expect(filterSummary({ unobserved: true })).toBe('観測なし');
  });

  it('lists one removable chip per applied filter, in URL order', () => {
    const filters = query('q=返金&drift=true&archived=false&category=abnormal&ownership=machine&target=Pay').filters;
    expect(filterChips(filters)).toEqual([
      { key: 'category', label: 'カテゴリ: 異常系' },
      { key: 'ownership', label: '所有: machine' },
      { key: 'drift', label: 'drift' },
      { key: 'archived', label: 'archived を除く' },
      { key: 'target', label: '対象: Pay' },
      { key: 'q', label: '検索: 返金' },
    ]);
    expect(filterChips({ is_stale: false, unobserved: true })).toEqual([
      { key: 'is_stale', label: 'stale なし' },
      { key: 'unobserved', label: '観測なし（承認済み）' },
    ]);
    expect(filterChips({})).toEqual([]);
  });

  it('removes one filter for a chip or a toggle, leaving the rest', () => {
    const filters = query('drift=true&archived=false&q=x').filters;
    expect(withoutFilter(filters, 'drift')).toEqual({ archived: false, q: 'x' });
    expect(filters).toEqual({ drift: true, archived: false, q: 'x' });
  });
});

describe('Shift+click range (I-35)', () => {
  it('spans from the last clicked row to the clicked one, in either direction', () => {
    expect(selectionRange(1, 4, 10)).toEqual([1, 2, 3, 4]);
    expect(selectionRange(4, 1, 10)).toEqual([1, 2, 3, 4]);
    expect(selectionRange(3, 3, 10)).toEqual([3]);
  });

  it('selects only the clicked row without a (valid) anchor', () => {
    expect(selectionRange(null, 2, 10)).toEqual([2]);
    expect(selectionRange(12, 2, 10)).toEqual([2]);
  });
});

describe('row reasons', () => {
  const base = { drift: false, isStale: false, unobserved: false, driftFields: [], lastSeenAt: null };
  const now = 10 * 24 * 60 * 60 * 1000;

  it('names the changed fields of a drift row', () => {
    expect(rowReasons({ ...base, drift: true, driftFields: ['Then', 'パラメータ'] }, now)).toEqual([
      { kind: 'drift', text: 'Then・パラメータ に差分' },
    ]);
    expect(rowReasons({ ...base, drift: true }, now)).toEqual([{ kind: 'drift', text: '最新の観測と差分あり' }]);
  });

  it('says since when a stale or unobserved row is not seen', () => {
    const threeDaysAgo = now - 3 * 24 * 60 * 60 * 1000;
    expect(rowReasons({ ...base, isStale: true, lastSeenAt: threeDaysAgo }, now)).toEqual([
      { kind: 'stale', text: '3日前から観測なし' },
    ]);
    expect(rowReasons({ ...base, unobserved: true, lastSeenAt: threeDaysAgo }, now)).toEqual([
      { kind: 'stale', text: '3日前から観測なし' },
    ]);
    // Same wording as the detail (formatSinceLastSeen): not 「たった今から観測なし」.
    expect(rowReasons({ ...base, unobserved: true, lastSeenAt: now - 30_000 }, now)).toEqual([
      { kind: 'stale', text: '直近の同期から観測なし' },
    ]);
    expect(rowReasons({ ...base, isStale: true }, now)).toEqual([{ kind: 'stale', text: '観測されていません' }]);
    expect(rowReasons(base, now)).toEqual([]);
  });
});

// S-08 sorted views on a real D1 (I-45): 信頼度の低い順 and 最終観測の新しい順, rows without a value last,
// ties in the default order, and keyset pages that neither skip nor repeat a row.
import { testCaseIdentities, testCases } from '@schema';
import { db } from 'void/db';
import { describe, expect, it } from 'vitest';
import { chunk, maxRowsPerInsert } from '../../src/server/db-utils';
import { listTestCasesSorted } from '../../src/server/testcase-sort';
import type { ListSort } from '../../src/schemas/enums';
import { insertOrganization, insertProject, testCaseRow } from './fixtures';

async function seed() {
  const pid = await insertProject(await insertOrganization());
  // [title, confidence, created_at, last_seen_at of its identities]
  const spec: Array<[string, number | null, number, Array<number>]> = [
    ['a', 0.9, 10, [500]],
    ['b', 0.4, 20, [100, 900]],
    ['c', null, 30, []],
    ['d', 0.4, 40, [300]],
    ['e', 0.7, 50, []],
    ['f', 0.9, 60, [500]],
  ];
  const rows = spec.map(([title, confidence, createdAt]) =>
    testCaseRow(pid, { title, confidence, createdAt, mirrorOrigin: 'e2e' }),
  );
  for (const part of chunk(rows, maxRowsPerInsert(testCases))) {
    await db.insert(testCases).values(part);
  }
  const identities = spec.flatMap(([, , , seen], i) =>
    seen.map((lastSeenAt, n) => ({
      id: crypto.randomUUID(),
      testCaseId: rows[i]!.id,
      projectId: pid,
      origin: `o${n}`,
      externalRef: `ref-${i}-${n}`,
      isStale: 0,
      lastSeenSyncToken: 'token',
      lastSeenAt,
      createdAt: 1,
    })),
  );
  for (const part of chunk(identities, maxRowsPerInsert(testCaseIdentities))) {
    await db.insert(testCaseIdentities).values(part);
  }
  return pid;
}

async function allPages(pid: string, sort: ListSort, limit: number, filters = {}) {
  const titles: Array<string> = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await listTestCasesSorted(pid, filters, sort, { cursor, limit });
    titles.push(...page.items.map((t) => t.title));
    expect(page.total).toBe(6);
    if (!page.nextCursor) {
      return titles;
    }
    cursor = page.nextCursor;
  }
  throw new Error('did not end');
}

describe('list sort (I-45)', () => {
  it('信頼度の低い順: ascending, ties newest first, no confidence last; pages neither skip nor repeat', async () => {
    const pid = await seed();
    const expected = ['d', 'b', 'e', 'f', 'a', 'c'];
    expect(await allPages(pid, 'confidence', 100)).toEqual(expected);
    expect(await allPages(pid, 'confidence', 1)).toEqual(expected);
    expect(await allPages(pid, 'confidence', 4)).toEqual(expected);
  });

  it('最終観測の新しい順: the newest identity of each case, never observed last', async () => {
    const pid = await seed();
    const expected = ['b', 'f', 'a', 'd', 'e', 'c'];
    expect(await allPages(pid, 'last_seen', 100)).toEqual(expected);
    expect(await allPages(pid, 'last_seen', 2)).toEqual(expected);
  });

  it('a malformed or default-order cursor is the first page; filters still apply', async () => {
    const pid = await seed();
    const first = await listTestCasesSorted(pid, {}, 'confidence', { cursor: 'not-a-cursor', limit: 2 });
    expect(first.items.map((t) => t.title)).toEqual(['d', 'b']);
    const filtered = await listTestCasesSorted(pid, { q: 'a' }, 'last_seen', { limit: 10 });
    expect(filtered.items.map((t) => t.title)).toEqual(['a']);
    expect(filtered.total).toBe(1);
  });
});

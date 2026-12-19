// The S-08 list's sorted views (`?sort=`, I-45): 信頼度の低い順 and 最終観測の新しい順, from data the list
// already reads (`test_cases.confidence`, the newest `last_seen_at` of the case's identities). Page-only:
// the REST list and the review queue keep the default order (created_at DESC, id DESC).
import { testCases } from '@schema';
import { and, db, desc, asc, eq, gt, lt, or, sql } from 'void/db';
import type { SQL } from 'void/db';
import type { ListSort } from '../schemas/enums';
import { countTestCases, listScope, toTestCase } from './testcases';
import type { Page, PageRequest, PageTestCaseFilters, TestCase } from './testcases';

/**
 * The sort key of a row, never NULL so the keyset compares plainly: rows without a value (no confidence,
 * never observed) sort last. Confidence is 0..1, so 2 is past every value in ascending order; last seen
 * is epoch ms, so -1 is past every value in descending order.
 */
const SORT_KEY: Record<ListSort, { key: SQL<number>; direction: 'asc' | 'desc' }> = {
  confidence: { key: sql<number>`COALESCE(${testCases.confidence}, 2)`, direction: 'asc' },
  // `test_cases.id` spelled out: Drizzle leaves a lone table's columns unqualified, which inside the
  // subquery would name the identity's own `id`.
  last_seen: {
    key: sql<number>`COALESCE((
      SELECT max(i.last_seen_at) FROM test_case_identities i WHERE i.test_case_id = test_cases.id
    ), -1)`,
    direction: 'desc',
  },
};

interface SortCursor {
  key: number;
  createdAt: number;
  id: string;
}

/** Opaque, page-only: base64url of `{"k":…,"c":…,"i":…}` (not the API cursor format, AC-066). */
function encodeSortCursor(cursor: SortCursor): string {
  const json = JSON.stringify({ k: cursor.key, c: cursor.createdAt, i: cursor.id });
  return btoa(String.fromCodePoint(...new TextEncoder().encode(json)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

/** Anything malformed (including a default-order cursor) is the first page, like the API (SC-24). */
function decodeSortCursor(text: string | undefined): SortCursor | null {
  if (text === undefined) {
    return null;
  }
  let parsed: unknown;
  try {
    const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = Uint8Array.from(binary, (ch) => ch.codePointAt(0) ?? 0);
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || !('k' in parsed) || !('c' in parsed) || !('i' in parsed)) {
    return null;
  }
  const { k, c, i } = parsed;
  if (typeof k !== 'number' || !Number.isFinite(k) || typeof c !== 'number' || !Number.isFinite(c)) {
    return null;
  }
  return typeof i === 'string' && i !== '' ? { key: k, createdAt: c, id: i } : null;
}

/**
 * One page of the list in `sort` order, ties broken like the default order (created_at DESC, id DESC).
 * Keyset pagination on (key, created_at, id); the scope binds at most a dozen values plus five for the
 * cursor (G-01).
 */
export async function listTestCasesSorted(
  projectId: string,
  filters: PageTestCaseFilters,
  sort: ListSort,
  page: PageRequest,
): Promise<Page<TestCase>> {
  const { key, direction } = SORT_KEY[sort];
  const cursor = decodeSortCursor(page.cursor);
  const past = direction === 'asc' ? gt : lt;
  const after = cursor
    ? or(
        past(key, cursor.key),
        and(
          eq(key, cursor.key),
          or(
            lt(testCases.createdAt, cursor.createdAt),
            and(eq(testCases.createdAt, cursor.createdAt), lt(testCases.id, cursor.id)),
          ),
        ),
      )
    : undefined;
  const [total, rows] = await Promise.all([
    countTestCases(projectId, filters),
    db
      .select({ row: testCases, sortKey: key })
      .from(testCases)
      .where(and(listScope(projectId, filters), after))
      .orderBy(direction === 'asc' ? asc(key) : desc(key), desc(testCases.createdAt), desc(testCases.id))
      .limit(page.limit + 1),
  ]);
  const hasMore = rows.length > page.limit;
  const pageRows = hasMore ? rows.slice(0, page.limit) : rows;
  const last = pageRows.at(-1);
  return {
    items: pageRows.map((r) => toTestCase(r.row)),
    total,
    nextCursor:
      hasMore && last
        ? encodeSortCursor({ key: Number(last.sortKey), createdAt: last.row.createdAt, id: last.row.id })
        : null,
    hasMore,
  };
}

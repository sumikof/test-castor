// Reference tests for D1 behavior our server code relies on, and for the db-utils helpers.
// They also show how to write a DB test: import `db` from 'void/db' exactly like server code does;
// tests/db/setup.ts points it at a fresh Miniflare D1 (all migrations applied) for this file.
import { organizations, testCaseHistory, testCases, users } from '@schema';
import { and, count, db, eq, inArray, sql } from 'void/db';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  batchChanges,
  chunk,
  D1_MAX_BOUND_PARAMETERS,
  maxRowsPerInsert,
  maxRowsPerStatement,
  PREVIOUS_STATEMENT_CHANGED,
} from '../../src/server/db-utils';
import { currentTestDatabase } from './current';
import { d1ErrorMessage, insertOrganization, insertProject, testCaseRow } from './fixtures';

let organizationId: string;
let projectId: string;

beforeAll(async () => {
  organizationId = await insertOrganization();
  projectId = await insertProject(organizationId);
});

describe('migrations', () => {
  it('creates every table of db/schema.ts', async () => {
    const rows = await currentTestDatabase()
      .d1.prepare(
        String.raw`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\_%' ESCAPE '\' ORDER BY name`,
      )
      .all<{ name: string }>();
    expect(rows.results.map((r) => r.name)).toEqual([
      'api_tokens',
      'organizations',
      'projects',
      'sessions',
      'sync_seen',
      'sync_sessions',
      'sync_staging',
      'test_case_history',
      'test_case_identities',
      'test_case_observations',
      'test_cases',
      'users',
    ]);
  });
});

describe('db.batch atomicity', () => {
  it('rolls back every statement when one fails', async () => {
    const userId = crypto.randomUUID();
    const user = {
      id: userId,
      organizationId,
      email: 'a@example.com',
      displayName: 'A',
      role: 'admin',
      createdAt: 1,
      updatedAt: 1,
    };
    const failure = db.batch([
      db.insert(users).values(user),
      // Same primary key → UNIQUE constraint failure on the second statement.
      db.insert(users).values({ ...user, email: 'b@example.com' }),
    ]);
    expect(await d1ErrorMessage(failure)).toMatch(/UNIQUE constraint failed/);
    expect(await db.select().from(users).where(eq(users.id, userId))).toEqual([]);
  });

  it('enforces foreign keys', async () => {
    expect(await d1ErrorMessage(db.insert(testCases).values(testCaseRow('no-such-project')))).toMatch(/FOREIGN KEY/);
  });
});

describe('optimistic concurrency (OCC) with batchChanges + PREVIOUS_STATEMENT_CHANGED', () => {
  async function updateTitle(id: string, expectedVersion: number, title: string): Promise<'ok' | 'conflict'> {
    const [updated] = await batchChanges([
      db
        .update(testCases)
        .set({ title, version: sql`${testCases.version} + 1` })
        .where(and(eq(testCases.id, id), eq(testCases.version, expectedVersion))),
      db
        .insert(testCaseHistory)
        .select(
          sql`SELECT ${crypto.randomUUID()}, ${id}, 'user:u1', 'updated', ${JSON.stringify({ title })}, 2 WHERE ${PREVIOUS_STATEMENT_CHANGED}`,
        ),
    ]);
    return updated === 0 ? 'conflict' : 'ok';
  }

  it('reports the change count per statement and writes history only when the update landed', async () => {
    const row = testCaseRow(projectId);
    await db.insert(testCases).values(row);

    expect(await updateTitle(row.id, 1, 'first')).toBe('ok');
    expect(await updateTitle(row.id, 1, 'stale writer')).toBe('conflict');

    const [current] = await db.select().from(testCases).where(eq(testCases.id, row.id));
    expect(current).toMatchObject({ title: 'first', version: 2 });
    const history = await db.select().from(testCaseHistory).where(eq(testCaseHistory.testCaseId, row.id));
    expect(history.map((h) => h.delta)).toEqual([JSON.stringify({ title: 'first' })]);
  });
});

describe('bound-parameter limit', () => {
  it(`rejects a statement with more than ${D1_MAX_BOUND_PARAMETERS} bound parameters`, async () => {
    const ids = Array.from({ length: D1_MAX_BOUND_PARAMETERS + 1 }, (_, i) => `id-${i}`);
    expect(await d1ErrorMessage(db.select().from(testCases).where(inArray(testCases.id, ids)))).toMatch(
      /too many SQL variables/,
    );
  });

  it('counts schema defaults: Drizzle binds them even when the row object omits them', async () => {
    const rows = Array.from({ length: 8 }, () => testCaseRow(projectId));
    // 10 keys per row object (80 parameters), but 14 bound per row once the 4 defaults are added (112).
    expect(Object.keys(rows[0]!).length * rows.length).toBeLessThan(D1_MAX_BOUND_PARAMETERS);
    expect(await d1ErrorMessage(db.insert(testCases).values(rows))).toMatch(/too many SQL variables/);
  });

  it('chunk + maxRowsPerInsert / maxRowsPerStatement keep bulk inserts and IN lists under the limit', async () => {
    const rows = Array.from({ length: 250 }, () => testCaseRow(projectId, { ownership: 'machine' }));
    for (const slice of chunk(rows, maxRowsPerInsert(testCases))) {
      await db.insert(testCases).values(slice);
    }
    let found = 0;
    for (const ids of chunk(
      rows.map((r) => r.id),
      maxRowsPerStatement(1, 1),
    )) {
      const [result] = await db
        .select({ n: count() })
        .from(testCases)
        .where(and(eq(testCases.projectId, projectId), inArray(testCases.id, ids)));
      found += result?.n ?? 0;
    }
    expect(found).toBe(250);
  });
});

describe('windowed deletes', () => {
  // Production D1 rejects `DELETE/UPDATE … LIMIT`, but Miniflare's SQLite accepts it, so tests cannot
  // catch that mistake: always window with `rowid IN (SELECT rowid … LIMIT n)`.
  it('deletes a bounded window with rowid IN (SELECT rowid … LIMIT n)', async () => {
    const ids = Array.from({ length: 5 }, () => crypto.randomUUID());
    await db.insert(organizations).values(ids.map((id) => ({ id, name: 'window', createdAt: 1, updatedAt: 1 })));

    const window = sql`rowid IN (SELECT rowid FROM ${organizations} WHERE ${organizations.name} = 'window' LIMIT 2)`;
    const [deleted] = await batchChanges([db.delete(organizations).where(window)]);
    expect(deleted).toBe(2);
    const [left] = await db.select({ n: count() }).from(organizations).where(eq(organizations.name, 'window'));
    expect(left?.n).toBe(3);
  });
});

describe('chunk / maxRowsPerStatement', () => {
  it('splits into slices of at most size elements', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
    expect(() => chunk([1], 0)).toThrow(RangeError);
  });

  it('computes rows per statement from the parameter budget', () => {
    expect(maxRowsPerStatement(1)).toBe(100);
    expect(maxRowsPerStatement(23)).toBe(4);
    expect(maxRowsPerStatement(1, 1)).toBe(99);
    expect(() => maxRowsPerStatement(101)).toThrow(RangeError);
  });
});

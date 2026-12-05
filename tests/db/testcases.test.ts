// Test case service against D1: OCC races, idempotent archive, bulk guard (B-09 / AC-191), keyset
// pagination scoping (SC-21) and the D1 bound-parameter limit.
import { testCaseHistory, testCases, users } from '@schema';
import { and, asc, db, eq } from 'void/db';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { resetClock, setClock } from '../../src/server/clock';
import {
  acceptFingerprint,
  archiveTestCase,
  bulkAction,
  createTestCase,
  getTestCase,
  listHistory,
  listTestCases,
  updateTestCase,
} from '../../src/server/testcases';
import { insertOrganization, insertProject, testCaseRow } from './fixtures';

let organizationId: string;
let projectId: string;
let userId: string;
let actor: string;

const baseInput = { title: 't', category: 'normal', given: 'g', when: 'w', then: 'th', status: 'draft' } as const;

beforeAll(async () => {
  organizationId = await insertOrganization();
  projectId = await insertProject(organizationId);
  userId = crypto.randomUUID();
  await db.insert(users).values({
    id: userId,
    organizationId,
    email: `${userId}@example.com`,
    displayName: 'Editor One',
    role: 'editor',
    createdAt: 1,
    updatedAt: 1,
  });
  actor = `user:${userId}`;
});

afterEach(() => {
  resetClock();
});

async function historyOf(testCaseId: string) {
  return db
    .select()
    .from(testCaseHistory)
    .where(eq(testCaseHistory.testCaseId, testCaseId))
    .orderBy(asc(testCaseHistory.createdAt), asc(testCaseHistory.id));
}

function deltaOf(entry: { delta: string }): unknown {
  const delta: unknown = JSON.parse(entry.delta);
  return delta;
}

const statusChangeSchema = z.object({ status: z.object({ before: z.string(), after: z.string() }) });

async function insertMachineDraft(overrides: Partial<typeof testCases.$inferInsert> = {}): Promise<string> {
  const row = testCaseRow(projectId, { ownership: 'machine', createdOrigin: 'ci', mirrorOrigin: 'ci', ...overrides });
  await db.insert(testCases).values(row);
  return row.id ?? '';
}

describe('create', () => {
  it('stores a human-owned manual test case and one created entry', async () => {
    setClock(() => 5000);
    const tc = await createTestCase(projectId, actor, { ...baseInput, metadata: { tags: ['a'], owner: 'qa' } });
    expect(tc).toMatchObject({ ownership: 'human', createdOrigin: 'manual', version: 1, updatedAt: 5000 });
    expect(await getTestCase(projectId, tc.id)).toEqual(tc);
    const history = await historyOf(tc.id);
    expect(history.map((h) => [h.action, h.delta, h.actor])).toEqual([['created', '{}', actor]]);
  });
});

describe('updateTestCase (OCC)', () => {
  it('two writers with the same expected version: exactly one wins, one history entry, version 2', async () => {
    const tc = await createTestCase(projectId, actor, baseInput);
    const results = await Promise.all([
      updateTestCase(projectId, tc.id, actor, 1, { title: 'first' }),
      updateTestCase(projectId, tc.id, actor, 1, { title: 'second' }),
    ]);
    expect(results.map((r) => r.kind).sort()).toEqual(['conflict', 'ok']);
    const current = await getTestCase(projectId, tc.id);
    expect(current?.version).toBe(2);
    const updates = (await historyOf(tc.id)).filter((h) => h.action === 'updated');
    expect(updates).toHaveLength(1);
    const winner = results.find((r) => r.kind === 'ok');
    expect(winner?.kind === 'ok' && winner.testCase.title).toBe(current?.title);
  });

  it('a stale version is a conflict that writes nothing', async () => {
    const tc = await createTestCase(projectId, actor, baseInput);
    expect(await updateTestCase(projectId, tc.id, actor, 7, { title: 'x' })).toEqual({ kind: 'conflict' });
    expect((await getTestCase(projectId, tc.id))?.title).toBe('t');
    expect(await historyOf(tc.id)).toHaveLength(1);
  });

  it('no-op save (B-08): same values change nothing and skip the version check', async () => {
    const id = await insertMachineDraft({ metadata: JSON.stringify({ tags: ['x'], owner: 'ci' }) });
    const before = await getTestCase(projectId, id);
    const result = await updateTestCase(projectId, id, actor, 99, {
      title: 'title',
      given: 'given',
      metadata: { owner: 'ci', tags: ['x'] },
    });
    expect(result).toEqual({ kind: 'ok', testCase: before });
    expect(await historyOf(id)).toHaveLength(0);
  });

  it('an edit keeps untouched columns (other metadata keys), moves machine → human, records updated + status_changed', async () => {
    const id = await insertMachineDraft({ metadata: JSON.stringify({ tags: ['x'], owner: 'ci' }) });
    setClock(() => 9000);
    const result = await updateTestCase(projectId, id, actor, 1, { title: 'edited', status: 'approved' });
    expect(result.kind).toBe('ok');
    const tc = await getTestCase(projectId, id);
    expect(tc).toMatchObject({
      title: 'edited',
      status: 'approved',
      ownership: 'human',
      version: 2,
      metadata: { tags: ['x'], owner: 'ci' },
      updatedAt: 9000,
    });
    // Both entries share one created_at; compare them in action order.
    const entries = (await historyOf(id)).map((h) => [h.action, deltaOf(h)]);
    expect(entries.sort(([a], [b]) => String(a).localeCompare(String(b)))).toEqual([
      ['status_changed', { status: { before: 'draft', after: 'approved' } }],
      ['updated', { title: { before: 'title', after: 'edited' } }],
    ]);
  });

  it('an invalid transition is reported before the version check', async () => {
    const id = await insertMachineDraft({ status: 'archived', ownership: 'human' });
    expect(await updateTestCase(projectId, id, actor, 42, { status: 'approved' })).toEqual({
      kind: 'invalid_transition',
    });
  });

  it('another project cannot see or edit the row', async () => {
    const other = await insertProject(organizationId);
    const tc = await createTestCase(projectId, actor, baseInput);
    expect(await getTestCase(other, tc.id)).toBeUndefined();
    expect(await updateTestCase(other, tc.id, actor, 1, { title: 'x' })).toEqual({ kind: 'not_found' });
  });
});

describe('archiveTestCase', () => {
  it('concurrent archives are idempotent: one status_changed entry, version bumped once', async () => {
    const id = await insertMachineDraft();
    const [a, b] = await Promise.all([archiveTestCase(projectId, id, actor), archiveTestCase(projectId, id, actor)]);
    expect(a?.status).toBe('archived');
    expect(b?.status).toBe('archived');
    const tc = await getTestCase(projectId, id);
    expect(tc).toMatchObject({ status: 'archived', ownership: 'human', version: 2 });
    expect((await historyOf(id)).filter((h) => h.action === 'status_changed')).toHaveLength(1);
    expect((await archiveTestCase(projectId, id, actor))?.version).toBe(2);
  });
});

describe('bulkAction', () => {
  it('follows the matrix and dedupes ids', async () => {
    const draft = await insertMachineDraft();
    const approved = await insertMachineDraft({ status: 'approved', ownership: 'human' });
    const archived = await insertMachineDraft({ status: 'archived', ownership: 'human' });
    const result = await bulkAction(projectId, [draft, draft, approved, archived, 'missing'], 'approve', actor);
    expect(result).toEqual({
      updated: 1,
      skipped: 1,
      errors: [
        { id: archived, code: 'VALIDATION_FAILED', message: 'cannot approve an archived test case' },
        { id: 'missing', code: 'NOT_FOUND', message: 'test case not found' },
      ],
    });
    expect(await getTestCase(projectId, draft)).toMatchObject({ status: 'approved', ownership: 'human', version: 2 });
  });

  it('AC-191: concurrent bulk actions never overwrite each other; version and history stay consistent', async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => insertMachineDraft()));
    const [approve, archive] = await Promise.all([
      bulkAction(projectId, ids, 'approve', actor),
      bulkAction(projectId, ids, 'archive', actor),
    ]);
    expect(approve.errors).toEqual([]);
    expect(archive.errors).toEqual([]);
    for (const id of ids) {
      const tc = await getTestCase(projectId, id);
      const changes = (await historyOf(id)).map((h) => statusChangeSchema.parse(deltaOf(h)).status);
      // Every write that landed has exactly one entry, chained from the previous state.
      expect(tc?.version).toBe(1 + changes.length);
      let status = 'draft';
      for (const change of changes) {
        expect(change.before).toBe(status);
        status = change.after;
      }
      expect(tc?.status).toBe(status);
    }
    const landed = ids.length * 2 - approve.skipped - archive.skipped;
    expect(approve.updated + archive.updated).toBe(landed);
  });

  it('100 ids (D1 bound-parameter limit): every row is read and updated', async () => {
    const rows = Array.from({ length: 100 }, () =>
      testCaseRow(projectId, { ownership: 'machine', createdOrigin: 'ci' }),
    );
    for (const row of rows) {
      await db.insert(testCases).values(row);
    }
    const result = await bulkAction(
      projectId,
      rows.map((r) => r.id ?? ''),
      'archive',
      actor,
    );
    expect(result).toEqual({ updated: 100, skipped: 0, errors: [] });
  });
});

describe('acceptFingerprint', () => {
  it('no drift → no_drift before the version check; with drift → cleared once', async () => {
    const id = await insertMachineDraft({ ownership: 'human', fingerprint: 'fp1' });
    expect(await acceptFingerprint(projectId, id, actor, 9)).toEqual({ kind: 'no_drift' });
    await db.update(testCases).set({ drift: 1 }).where(eq(testCases.id, id));
    expect(await acceptFingerprint(projectId, id, actor, 9)).toEqual({ kind: 'conflict' });
    const results = await Promise.all([
      acceptFingerprint(projectId, id, actor, 1),
      acceptFingerprint(projectId, id, actor, 1),
    ]);
    expect(results.filter((r) => r.kind === 'ok')).toHaveLength(1);
    expect(await getTestCase(projectId, id)).toMatchObject({ drift: false, version: 2, fingerprint: 'fp1' });
    expect((await historyOf(id)).map(deltaOf)).toEqual([
      { drift: { before: true, after: false }, fingerprint: { before: 'fp1', after: 'fp1' } },
    ]);
  });
});

describe('keyset pagination (SC-21)', () => {
  it('rows sharing one created_at: the walk is complete, and a cursor never escapes project or filters', async () => {
    const pageProject = await insertProject(organizationId);
    const emptyProject = await insertProject(organizationId);
    for (let i = 0; i < 7; i++) {
      await db.insert(testCases).values(testCaseRow(pageProject, { createdAt: 777 }));
    }
    const seen: Array<string> = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await listTestCases(pageProject, {}, { cursor, limit: 2 });
      expect(page.total).toBe(7);
      seen.push(...page.items.map((i) => i.id));
      if (!page.nextCursor) {
        break;
      }
      cursor = page.nextCursor;
    }
    expect(new Set(seen).size).toBe(7);

    const first = await listTestCases(pageProject, {}, { limit: 1 });
    const leaked = await listTestCases(emptyProject, {}, { cursor: first.nextCursor ?? '', limit: 50 });
    expect(leaked).toEqual({ items: [], total: 0, nextCursor: null, hasMore: false });
    const filtered = await listTestCases(
      pageProject,
      { status: 'approved' },
      { cursor: first.nextCursor ?? '', limit: 50 },
    );
    expect(filtered.items).toEqual([]);
  });

  it('history: newest first with actor_display (user name, else raw actor)', async () => {
    setClock(() => 100);
    const tc = await createTestCase(projectId, actor, baseInput);
    setClock(() => 200);
    await updateTestCase(projectId, tc.id, 'token:gone', 1, { title: 'x' });
    const page = await listHistory(projectId, tc.id, { limit: 10 });
    expect(page?.items.map((i) => [i.action, i.actorDisplay])).toEqual([
      ['updated', 'token:gone'],
      ['created', 'Editor One'],
    ]);
    expect(await listHistory(projectId, 'missing', { limit: 10 })).toBeUndefined();
  });

  it('target filter escapes LIKE metacharacters', async () => {
    const p = await insertProject(organizationId);
    await db.insert(testCases).values(testCaseRow(p, { target: 'a%b' }));
    await db.insert(testCases).values(testCaseRow(p, { target: 'axb' }));
    const page = await listTestCases(p, { target: '%' }, { limit: 10 });
    expect(page.items.map((i) => i.target)).toEqual(['a%b']);
    const both = await db
      .select({ id: testCases.id })
      .from(testCases)
      .where(and(eq(testCases.projectId, p)));
    expect(both).toHaveLength(2);
  });
});

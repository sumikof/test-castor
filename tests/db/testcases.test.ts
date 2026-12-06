// Test case service against D1: OCC races, idempotent archive, bulk guard (B-09 / AC-191), keyset
// pagination scoping (SC-21) and the D1 bound-parameter limit.
import { syncSessions, testCaseHistory, testCaseObservations, testCases, users } from '@schema';
import { and, asc, db, eq } from 'void/db';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { resetClock, setClock } from '../../src/server/clock';
import {
  acceptFingerprint,
  adoptObservation,
  archiveTestCase,
  bulkAction,
  bulkActionFromPage,
  createTestCase,
  getTestCase,
  listHistory,
  listTestCases,
  nextInList,
  queuePosition,
  updateAndAcceptObservation,
  updateTestCase,
} from '../../src/server/testcases';
import { chunk, maxRowsPerInsert } from '../../src/server/db-utils';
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

  it('E23 (REST) keeps approving stale / drift drafts and its response has no excluded count', async () => {
    const stale = await insertMachineDraft({ isStale: 1 });
    const drift = await insertMachineDraft({ ownership: 'human', drift: 1 });
    expect(await bulkAction(projectId, [stale, drift], 'approve', actor)).toEqual({
      updated: 2,
      skipped: 0,
      errors: [],
    });
  });
});

describe('bulkActionFromPage (S-15, I-41)', () => {
  it('leaves stale / drift drafts out of an approval by default, decided from the rows (not the caller)', async () => {
    const plain = await insertMachineDraft();
    const stale = await insertMachineDraft({ isStale: 1 });
    const drift = await insertMachineDraft({ ownership: 'human', drift: 1 });
    const both = await insertMachineDraft({ ownership: 'human', drift: 1, isStale: 1 });
    const approved = await insertMachineDraft({ status: 'approved', ownership: 'human', isStale: 1 });
    const result = await bulkActionFromPage(projectId, [plain, stale, drift, both, approved], 'approve', actor, {
      includeFlagged: false,
    });
    // The approved row is skipped as before; a flagged non-draft is not "excluded" (it would not change).
    expect(result).toEqual({ updated: 1, skipped: 1, errors: [], excluded: 3 });
    expect(await getTestCase(projectId, plain)).toMatchObject({ status: 'approved', ownership: 'human' });
    for (const id of [stale, drift, both]) {
      const tc = await getTestCase(projectId, id);
      expect(tc).toMatchObject({ status: 'draft', version: 1 });
      expect(await historyOf(id)).toEqual([]);
    }
    expect((await getTestCase(projectId, stale))?.ownership).toBe('machine');
  });

  it('includes them when asked; other actions never exclude', async () => {
    const stale = await insertMachineDraft({ isStale: 1 });
    const drift = await insertMachineDraft({ ownership: 'human', drift: 1 });
    expect(await bulkActionFromPage(projectId, [stale, drift], 'approve', actor, { includeFlagged: true })).toEqual({
      updated: 2,
      skipped: 0,
      errors: [],
      excluded: 0,
    });
    expect(await getTestCase(projectId, stale)).toMatchObject({ status: 'approved', ownership: 'human' });
    const staleDraft = await insertMachineDraft({ isStale: 1 });
    expect(await bulkActionFromPage(projectId, [staleDraft], 'archive', actor, { includeFlagged: false })).toEqual({
      updated: 1,
      skipped: 0,
      errors: [],
      excluded: 0,
    });
  });

  it('G-01: more than 100 ids are read in chunks and the exclusion holds across them', async () => {
    const rows = Array.from({ length: 150 }, (_, i) =>
      testCaseRow(projectId, { ownership: 'machine', createdOrigin: 'ci', isStale: i % 3 === 0 ? 1 : 0 }),
    );
    for (const part of chunk(rows, maxRowsPerInsert(testCases))) {
      await db.insert(testCases).values(part);
    }
    const ids = rows.map((r) => r.id ?? '');
    const result = await bulkActionFromPage(projectId, ids, 'approve', actor, { includeFlagged: false });
    expect(result).toEqual({ updated: 100, skipped: 0, errors: [], excluded: 50 });
    const flaggedIds = ids.filter((_, i) => i % 3 === 0);
    for (const id of [flaggedIds[0] ?? '', flaggedIds.at(-1) ?? '']) {
      expect((await getTestCase(projectId, id))?.status).toBe('draft');
    }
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

describe('adoptObservation / updateAndAcceptObservation (I-08, I-27, I-29)', () => {
  /** A committed sync session of origin `ci` and one observation of the case in it; returns its id. */
  async function addObservation(
    id: string,
    observed: { given: string; when: string; then: string; parameters: Array<object> },
    options: { fingerprint?: string; createdAt?: number; status?: string } = {},
  ): Promise<string> {
    const token = crypto.randomUUID();
    await db.insert(syncSessions).values({
      token,
      projectId,
      origin: 'ci',
      status: options.status ?? 'committed',
      startedAt: 10,
      expiresAt: 20,
      committedAt: 15,
    });
    const observationId = crypto.randomUUID();
    await db.insert(testCaseObservations).values({
      id: observationId,
      testCaseId: id,
      externalRef: `ref-${id}`,
      projectId,
      fingerprint: options.fingerprint ?? 'fp2',
      observed: JSON.stringify({ ...observed, source_ref: { file: 'a.java' }, schema_version: '1.0' }),
      syncToken: token,
      origin: 'ci',
      createdAt: options.createdAt ?? 15,
    });
    return observationId;
  }

  /** A human-owned approved case with drift and one committed observation of its mirror origin. */
  async function driftedCase(observed: { given: string; when: string; then: string; parameters: Array<object> }) {
    const id = await insertMachineDraft({
      ownership: 'human',
      status: 'approved',
      fingerprint: 'fp1',
      drift: 1,
      given: 'g',
      when: 'w',
      then: 'th',
    });
    const observationId = await addObservation(id, observed);
    return { id, observationId };
  }

  it('adopt replaces the compared fields and accepts the drift in one write: updated + status_changed, version + 2', async () => {
    const parameters = [{ name: 'p', inputs: { a: 1 }, expected: '409' }];
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'th observed', parameters });
    const result = await adoptObservation(projectId, id, actor, { version: 1, observationId });
    expect(result.kind).toBe('ok');
    expect(await getTestCase(projectId, id)).toMatchObject({
      then: 'th observed',
      given: 'g',
      parameters,
      drift: false,
      fingerprint: 'fp2',
      version: 3,
      ownership: 'human',
      status: 'approved',
      title: 'title',
    });
    const history = await historyOf(id);
    expect(history.map((h) => h.action)).toEqual(['updated', 'status_changed']);
    expect(history.map(deltaOf)).toEqual([
      { then: { before: 'th', after: 'th observed' }, parameters: { before: null, after: parameters } },
      { drift: { before: true, after: false }, fingerprint: { before: 'fp1', after: 'fp2' } },
    ]);
  });

  it('a newer observation arriving between opening and confirming changes nothing (observation_changed)', async () => {
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'reviewed', parameters: [] });
    // Sync commit does not bump the version of a drifted human case: only the observation id tells.
    await addObservation(
      id,
      { given: 'g', when: 'w', then: 'not reviewed', parameters: [] },
      {
        fingerprint: 'fp3',
        createdAt: 16,
      },
    );
    expect(await adoptObservation(projectId, id, actor, { version: 1, observationId })).toEqual({
      kind: 'observation_changed',
    });
    expect(await getTestCase(projectId, id)).toMatchObject({ then: 'th', drift: true, fingerprint: 'fp1', version: 1 });
    expect(await historyOf(id)).toEqual([]);
  });

  it('an observation of an uncommitted session is not the latest (G-04): the reviewed one is still adopted', async () => {
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'reviewed', parameters: [] });
    await addObservation(
      id,
      { given: 'g', when: 'w', then: 'pending', parameters: [] },
      {
        fingerprint: 'fp3',
        createdAt: 16,
        status: 'active',
      },
    );
    expect((await adoptObservation(projectId, id, actor, { version: 1, observationId })).kind).toBe('ok');
    expect(await getTestCase(projectId, id)).toMatchObject({ then: 'reviewed', fingerprint: 'fp2', drift: false });
  });

  it('a stale version or unknown observation changes nothing; without drift: no_drift', async () => {
    const { id, observationId } = await driftedCase({ given: 'g2', when: 'w', then: 'th', parameters: [] });
    expect(await adoptObservation(projectId, id, actor, { version: 7, observationId })).toEqual({ kind: 'conflict' });
    expect(await adoptObservation(projectId, id, actor, { version: 1, observationId: '' })).toEqual({
      kind: 'observation_changed',
    });
    expect(await getTestCase(projectId, id)).toMatchObject({ given: 'g', drift: true, version: 1 });
    expect(await historyOf(id)).toEqual([]);
    const plain = await insertMachineDraft({ ownership: 'human' });
    expect(await adoptObservation(projectId, plain, actor, { version: 1, observationId })).toEqual({
      kind: 'no_drift',
    });
    expect(await adoptObservation(projectId, crypto.randomUUID(), actor, { version: 1, observationId })).toEqual({
      kind: 'not_found',
    });
  });

  it('two concurrent adopts of the same review: one wins, the other is a conflict, history written once', async () => {
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'th observed', parameters: [] });
    const results = await Promise.all([
      adoptObservation(projectId, id, actor, { version: 1, observationId }),
      adoptObservation(projectId, id, actor, { version: 1, observationId }),
    ]);
    expect(results.map((r) => r.kind).sort()).toEqual(['conflict', 'ok']);
    expect(await getTestCase(projectId, id)).toMatchObject({ version: 3, drift: false });
    expect((await historyOf(id)).map((h) => h.action)).toEqual(['updated', 'status_changed']);
  });

  it('content already equal to the observation: only the acceptance (one entry, version + 1)', async () => {
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'th', parameters: [] });
    // parameters null vs [] differ for the structured diff: make the stored value the observation's.
    await db.update(testCases).set({ parameters: '[]' }).where(eq(testCases.id, id));
    const result = await adoptObservation(projectId, id, actor, { version: 1, observationId });
    expect(result.kind).toBe('ok');
    expect(await getTestCase(projectId, id)).toMatchObject({ drift: false, fingerprint: 'fp2', version: 2 });
    expect((await historyOf(id)).map((h) => h.action)).toEqual(['status_changed']);
  });

  it('「drift を解消」 pinned (empty patch): only the reviewed fingerprint, one entry, version + 1', async () => {
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'th observed', parameters: [] });
    expect((await updateAndAcceptObservation(projectId, id, actor, { version: 1, observationId }, {})).kind).toBe('ok');
    expect(await getTestCase(projectId, id)).toMatchObject({
      then: 'th',
      drift: false,
      fingerprint: 'fp2',
      version: 2,
    });
    expect((await historyOf(id)).map((h) => [h.action, deltaOf(h)])).toEqual([
      ['status_changed', { drift: { before: true, after: false }, fingerprint: { before: 'fp1', after: 'fp2' } }],
    ]);
  });

  it('「drift を解消」 pinned: a newer observation since the dialog opened changes nothing', async () => {
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'reviewed', parameters: [] });
    await addObservation(
      id,
      { given: 'g', when: 'w', then: 'newer', parameters: [] },
      { fingerprint: 'fp3', createdAt: 16 },
    );
    expect(await updateAndAcceptObservation(projectId, id, actor, { version: 1, observationId }, {})).toEqual({
      kind: 'observation_changed',
    });
    expect(await getTestCase(projectId, id)).toMatchObject({ drift: true, fingerprint: 'fp1', version: 1 });
    expect(await historyOf(id)).toEqual([]);
  });

  it('save and resolve (I-29): the user patch, then the acceptance, atomically', async () => {
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'th observed', parameters: [] });
    const result = await updateAndAcceptObservation(
      projectId,
      id,
      actor,
      { version: 1, observationId },
      {
        then: 'th edited',
        title: 'renamed',
      },
    );
    expect(result.kind).toBe('ok');
    expect(await getTestCase(projectId, id)).toMatchObject({
      then: 'th edited',
      title: 'renamed',
      drift: false,
      fingerprint: 'fp2',
      version: 3,
    });
    expect((await historyOf(id)).map((h) => [h.action, deltaOf(h)])).toEqual([
      ['updated', { title: { before: 'title', after: 'renamed' }, then: { before: 'th', after: 'th edited' } }],
      ['status_changed', { drift: { before: true, after: false }, fingerprint: { before: 'fp1', after: 'fp2' } }],
    ]);
  });

  it('save and resolve: no field changed → only the acceptance; a newer observation or an invalid transition → nothing', async () => {
    const { id, observationId } = await driftedCase({ given: 'g', when: 'w', then: 'th observed', parameters: [] });
    expect(
      await updateAndAcceptObservation(projectId, id, actor, { version: 1, observationId }, { status: 'archived' }),
    ).toMatchObject({ kind: 'ok' });
    // approved → archived is allowed; archived → approved is not.
    const other = await driftedCase({ given: 'g', when: 'w', then: 'x', parameters: [] });
    await db.update(testCases).set({ status: 'archived' }).where(eq(testCases.id, other.id));
    expect(
      await updateAndAcceptObservation(
        projectId,
        other.id,
        actor,
        { version: 1, observationId: other.observationId },
        {
          status: 'approved',
        },
      ),
    ).toEqual({ kind: 'invalid_transition' });
    expect(await getTestCase(projectId, other.id)).toMatchObject({ drift: true, version: 1 });

    const same = await driftedCase({ given: 'g', when: 'w', then: 'x', parameters: [] });
    expect(
      await updateAndAcceptObservation(
        projectId,
        same.id,
        actor,
        { version: 1, observationId: same.observationId },
        {
          then: 'th',
        },
      ),
    ).toMatchObject({ kind: 'ok' });
    expect(await getTestCase(projectId, same.id)).toMatchObject({ drift: false, version: 2, then: 'th' });
    expect((await historyOf(same.id)).map((h) => h.action)).toEqual(['status_changed']);

    const raced = await driftedCase({ given: 'g', when: 'w', then: 'x', parameters: [] });
    await addObservation(raced.id, { given: 'g', when: 'w', then: 'y', parameters: [] }, { createdAt: 99 });
    expect(
      await updateAndAcceptObservation(
        projectId,
        raced.id,
        actor,
        { version: 1, observationId: raced.observationId },
        { then: 'mine' },
      ),
    ).toEqual({ kind: 'observation_changed' });
    expect(await getTestCase(projectId, raced.id)).toMatchObject({ then: 'th', drift: true, version: 1 });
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

describe('page-only list options', () => {
  it('q matches a substring of the title or the target, escaping LIKE metacharacters', async () => {
    const p = await insertProject(organizationId);
    await db.insert(testCases).values(testCaseRow(p, { title: '返金済みの決済を再返金する', target: null }));
    await db.insert(testCases).values(testCaseRow(p, { title: 'charge', target: 'RefundService#refund' }));
    await db.insert(testCases).values(testCaseRow(p, { title: '100% 割引', target: 'x' }));
    await db.insert(testCases).values(testCaseRow(p, { title: '1000 円', target: 'y' }));
    const titles = async (q: string) => (await listTestCases(p, { q }, { limit: 10 })).items.map((i) => i.title).sort();
    expect(await titles('返金')).toEqual(['返金済みの決済を再返金する']);
    expect(await titles('refund')).toEqual(['charge']);
    expect(await titles('%')).toEqual(['100% 割引']);
    expect((await listTestCases(p, { q: '返金', status: 'approved' }, { limit: 10 })).total).toBe(0);
  });

  it('queuePosition: n / N, 残り N and neighbours in list order, also once the case leaves the filter', async () => {
    const p = await insertProject(organizationId);
    const other = await insertProject(organizationId);
    // created_at 500..100: list order (newest first) is d0, d1, a2, d3, d4; a2 is approved.
    const ids: Array<string> = [];
    for (let i = 0; i < 5; i++) {
      const row = testCaseRow(p, { createdAt: 500 - i * 100, status: i === 2 ? 'approved' : 'draft' });
      await db.insert(testCases).values(row);
      ids.push(row.id ?? '');
    }
    await db.insert(testCases).values(testCaseRow(other, { createdAt: 450, status: 'draft' }));
    const at = (i: number) => ({ id: ids[i] ?? '', createdAt: 500 - i * 100 });

    expect(await queuePosition(p, { status: 'draft' }, at(0))).toEqual({
      index: 1,
      total: 4,
      remaining: 4,
      prevId: null,
      nextId: ids[1],
    });
    expect(await queuePosition(p, { status: 'draft' }, at(3))).toEqual({
      index: 3,
      total: 4,
      remaining: 2,
      prevId: ids[1],
      nextId: ids[4],
    });
    // a2 does not match status=draft (e.g. just approved): no index, but the queue goes on around it
    // and 残り counts the two drafts after it.
    expect(await queuePosition(p, { status: 'draft' }, at(2))).toEqual({
      index: null,
      total: 4,
      remaining: 2,
      prevId: ids[1],
      nextId: ids[3],
    });
    expect(await queuePosition(p, {}, at(4))).toEqual({
      index: 5,
      total: 5,
      remaining: 1,
      prevId: ids[3],
      nextId: null,
    });

    // ties on created_at are broken by id, as in the list
    const tie = await insertProject(organizationId);
    for (let i = 0; i < 3; i++) {
      await db.insert(testCases).values(testCaseRow(tie, { createdAt: 9 }));
    }
    const listed = (await listTestCases(tie, {}, { limit: 10 })).items;
    const mid = listed[1];
    expect(mid).toBeDefined();
    expect(await queuePosition(tie, {}, { id: mid?.id ?? '', createdAt: 9 })).toEqual({
      index: 2,
      total: 3,
      remaining: 2,
      prevId: listed[0]?.id,
      nextId: listed[2]?.id,
    });
    // nextInList (I-34): the queue step's one-row read agrees with queuePosition's nextId.
    for (const [filters, i] of [
      [{ status: 'draft' }, 0],
      [{ status: 'draft' }, 2],
      [{ status: 'draft' }, 4],
      [{}, 1],
    ] as const) {
      expect(await nextInList(p, filters, at(i))).toBe((await queuePosition(p, filters, at(i))).nextId);
    }
    expect(await nextInList(tie, {}, { id: mid?.id ?? '', createdAt: 9 })).toBe(listed[2]?.id);
  });
});

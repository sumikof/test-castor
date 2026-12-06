// S-08 list on a real D1 (C3): the page-only 観測なし filter and its count (I-30), the rows' observation
// signals (last observed, 信頼度, changed fields of drift rows), q on the id, and the origin syncs (I-34).
import { syncSessions, testCaseIdentities, testCaseObservations, testCases } from '@schema';
import { db } from 'void/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetClock, setClock } from '../../src/server/clock';
import { chunk, maxRowsPerInsert } from '../../src/server/db-utils';
import { listOriginSyncs } from '../../src/server/sync/status';
import { projectAttention } from '../../src/server/projects';
import { listRowSignals, listTestCases } from '../../src/server/testcases';
import { ATTENTION_FILTERS, listQueryPairs, parseListQuery } from '../../src/ui/testcase-list';
import { insertOrganization, insertProject, testCaseRow } from './fixtures';
import { TEST_CONFIG } from './test-config';

vi.mock('../../src/server/config', async (importOriginal) => {
  const { TEST_CONFIG: config } = await import('./test-config');
  return { ...(await importOriginal<typeof import('../../src/server/config')>()), getConfig: () => config };
});

const NOW = 1_000_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

afterEach(() => {
  resetClock();
});

function identity(projectId: string, testCaseId: string, origin: string, isStale: number, lastSeenAt: number | null) {
  return {
    id: crypto.randomUUID(),
    testCaseId,
    projectId,
    origin,
    externalRef: `${origin}:${testCaseId}`,
    isStale,
    lastSeenSyncToken: lastSeenAt === null ? null : 'token',
    lastSeenAt,
    createdAt: 1,
  };
}

const listed = async (pid: string, filters: Record<string, string>) => {
  const params = new URLSearchParams(filters);
  const query = parseListQuery((key) => params.get(key) ?? undefined);
  return listTestCases(pid, query.filters, { limit: 100 });
};

describe('観測なし (approved and no longer observed, I-30)', () => {
  it('selects approved cases whose live identities are all stale; count = the rows of the link', async () => {
    setClock(() => NOW);
    const pid = await insertProject(await insertOrganization());
    const gone = testCaseRow(pid, { status: 'approved', mirrorOrigin: 'e2e', title: 'gone' });
    const goneTwoOrigins = testCaseRow(pid, { status: 'approved', mirrorOrigin: 'e2e', title: 'gone2' });
    const partly = testCaseRow(pid, { status: 'approved', mirrorOrigin: 'e2e', title: 'partly' });
    const seen = testCaseRow(pid, { status: 'approved', mirrorOrigin: 'e2e', title: 'seen' });
    const frozen = testCaseRow(pid, { status: 'approved', mirrorOrigin: 'e2e', title: 'frozen' });
    const alreadyStale = testCaseRow(pid, { status: 'approved', isStale: 1, title: 'already stale' });
    const draftGone = testCaseRow(pid, { status: 'draft', ownership: 'machine', title: 'draft' });
    const archivedGone = testCaseRow(pid, { status: 'archived', title: 'archived' });
    const manual = testCaseRow(pid, { status: 'approved', title: 'manual' });
    const rows = [gone, goneTwoOrigins, partly, seen, frozen, alreadyStale, draftGone, archivedGone, manual];
    for (const part of chunk(rows, maxRowsPerInsert(testCases))) {
      await db.insert(testCases).values(part);
    }
    const recent = NOW - DAY;
    const expired = NOW - TEST_CONFIG.identityTtlMs - DAY;
    const identities = [
      identity(pid, gone.id, 'e2e', 1, recent),
      identity(pid, goneTwoOrigins.id, 'e2e', 1, recent),
      identity(pid, goneTwoOrigins.id, 'api', 1, recent - DAY),
      identity(pid, partly.id, 'e2e', 1, recent),
      identity(pid, partly.id, 'api', 0, recent),
      identity(pid, seen.id, 'e2e', 0, recent),
      // Past the identity TTL: frozen identities are not live, as in the sync rollup.
      identity(pid, frozen.id, 'e2e', 1, expired),
      identity(pid, alreadyStale.id, 'e2e', 1, recent),
      identity(pid, draftGone.id, 'e2e', 1, recent),
      identity(pid, archivedGone.id, 'e2e', 1, recent),
    ];
    for (const part of chunk(identities, maxRowsPerInsert(testCaseIdentities))) {
      await db.insert(testCaseIdentities).values(part);
    }

    // The summary link's URL, parsed back as the page does.
    const page = await listed(pid, Object.fromEntries(listQueryPairs({ filters: ATTENTION_FILTERS.unobserved })));
    expect(page.items.map((tc) => tc.title).sort()).toEqual(['gone', 'gone2']);
    expect((await projectAttention(pid)).unobserved).toBe(page.total);
    // Disjoint from stale: the already stale approved case is counted there, not here.
    expect((await listed(pid, { is_stale: 'true', archived: 'false' })).items.map((tc) => tc.title)).toEqual([
      'already stale',
    ]);

    const all = await listTestCases(pid, {}, { limit: 100 });
    const signals = await listRowSignals(pid, all.items);
    const unobserved = all.items.filter((tc) => signals.get(tc.id)?.unobserved).map((tc) => tc.title);
    expect(unobserved.sort()).toEqual(['gone', 'gone2']);
    expect(signals.get(goneTwoOrigins.id)?.lastSeenAt).toBe(recent);
    expect(signals.get(manual.id)?.lastSeenAt).toBeNull();
  });
});

describe('row signals', () => {
  it('reads confidence, the newest last-seen time and the fields a drift row changed (committed observations only)', async () => {
    setClock(() => NOW);
    const pid = await insertProject(await insertOrganization());
    const drifted = testCaseRow(pid, {
      status: 'approved',
      mirrorOrigin: 'e2e',
      drift: 1,
      confidence: 0.87,
      given: 'g',
      when: 'w',
      then: 'old then',
      parameters: '[]',
    });
    const plain = testCaseRow(pid, { status: 'draft', ownership: 'machine', mirrorOrigin: 'e2e', confidence: 0.5 });
    await db.insert(testCases).values([drifted, plain]);
    await db.insert(syncSessions).values([
      { token: 'done', projectId: pid, origin: 'e2e', status: 'committed', startedAt: 1, expiresAt: 2, committedAt: 2 },
      { token: 'open', projectId: pid, origin: 'e2e', status: 'active', startedAt: 3, expiresAt: NOW + DAY },
    ]);
    const observed = (then: string, given = 'g') =>
      JSON.stringify({ given, when: 'w', then, parameters: [], source_ref: {}, schema_version: '1.0' });
    await db.insert(testCaseObservations).values([
      {
        id: 'o1',
        testCaseId: drifted.id,
        externalRef: 'r',
        projectId: pid,
        fingerprint: 'fp-2',
        observed: observed('new then'),
        syncToken: 'done',
        origin: 'e2e',
        createdAt: 10,
      },
      // A newer observation of an uncommitted session stays invisible (G-04).
      {
        id: 'o2',
        testCaseId: drifted.id,
        externalRef: 'r',
        projectId: pid,
        fingerprint: 'fp-3',
        observed: observed('newer then', 'other given'),
        syncToken: 'open',
        origin: 'e2e',
        createdAt: 20,
      },
    ]);
    await db
      .insert(testCaseIdentities)
      .values([identity(pid, drifted.id, 'e2e', 0, NOW - 5), identity(pid, drifted.id, 'api', 0, NOW - 50)]);

    const page = await listTestCases(pid, {}, { limit: 100 });
    const signals = await listRowSignals(pid, page.items);
    expect(signals.get(drifted.id)).toEqual({
      lastSeenAt: NOW - 5,
      confidence: 0.87,
      unobserved: false,
      driftFields: ['then'],
    });
    expect(signals.get(plain.id)).toEqual({ lastSeenAt: null, confidence: 0.5, unobserved: false, driftFields: [] });
  });

  it('chunks more ids than one statement may bind (G-01)', async () => {
    setClock(() => NOW);
    const pid = await insertProject(await insertOrganization());
    const rows = Array.from({ length: 100 }, (_, i) => testCaseRow(pid, { title: `t${i}`, createdAt: i + 1 }));
    for (const part of chunk(rows, maxRowsPerInsert(testCases))) {
      await db.insert(testCases).values(part);
    }
    const page = await listTestCases(pid, {}, { limit: 100 });
    expect((await listRowSignals(pid, page.items)).size).toBe(100);
  });
});

describe('list search and origins', () => {
  it('q also matches the start of the id (the 8 characters a row shows)', async () => {
    const pid = await insertProject(await insertOrganization());
    const row = testCaseRow(pid, { id: 'abcdef12-0000-4000-8000-000000000000', title: 'x' });
    await db.insert(testCases).values([row, testCaseRow(pid, { title: 'y has abcdef12 inside' })]);
    expect((await listed(pid, { q: 'abcdef12' })).total).toBe(2);
    expect((await listed(pid, { q: 'cdef12-0' })).total).toBe(0);
  });

  it('listOriginSyncs is the origins part of the sync status (newest committed session per origin)', async () => {
    const pid = await insertProject(await insertOrganization());
    await db.insert(syncSessions).values([
      {
        token: 'a1',
        projectId: pid,
        origin: 'b-origin',
        status: 'committed',
        startedAt: 1,
        expiresAt: 2,
        committedAt: 5,
        createdCount: 1,
        changedCount: 0,
        staledCount: 0,
      },
      {
        token: 'a2',
        projectId: pid,
        origin: 'b-origin',
        status: 'committed',
        startedAt: 1,
        expiresAt: 2,
        committedAt: 9,
        createdCount: 2,
        changedCount: 1,
        staledCount: 3,
      },
      { token: 'a3', projectId: pid, origin: 'a-origin', status: 'expired', startedAt: 1, expiresAt: 2 },
    ]);
    expect(await listOriginSyncs(pid)).toEqual([
      { origin: 'b-origin', lastCommittedAt: 9, lastSummary: { created: 2, changed: 1, staled: 3 } },
    ]);
  });
});

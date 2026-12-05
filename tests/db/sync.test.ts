// Sync pipeline against D1: sessions, chunk fence, commit steps 0–8, windowing (B-24 identical results,
// livelock regression), rollup vs the domain rule, and the D1 bound-parameter limit.
import { syncSessions, testCaseHistory, testCaseIdentities, testCases } from '@schema';
import { asc, db, eq, inArray } from 'void/db';
import { beforeAll, describe, expect, it } from 'vitest';
import { computeCanonicalIsStale } from '../../src/domain/sync-commit';
import type { ObservationInput } from '../../src/schemas/sync';
import { appendSyncChunk } from '../../src/server/sync/chunk';
import { commitSync } from '../../src/server/sync/commit';
import type { CommitSyncResult } from '../../src/server/sync/commit';
import { SYNC_SESSION_SLIDING_MS, startSyncSession } from '../../src/server/sync/sessions';
import { getSyncStatus } from '../../src/server/sync/status';
import { getTestCase, updateTestCase } from '../../src/server/testcases';
import { insertOrganization, insertProject } from './fixtures';

const DAY_MS = 24 * 60 * 60 * 1000;
const TTL_MS = 90 * DAY_MS;
const BASE = 1_700_000_000_000;
const ACTOR = 'token:test-token';

let organizationId: string;

beforeAll(async () => {
  organizationId = await insertOrganization();
});

function obs(ref: string, fingerprint: string, extra: Partial<ObservationInput> = {}): ObservationInput {
  return {
    external_ref: ref,
    fingerprint,
    observed: {
      title: `title ${ref} ${fingerprint}`,
      given: `given ${fingerprint}`,
      when: 'when',
      then: 'then',
      parameters: [{ inputs: { n: 1 }, expected: fingerprint }],
      source_ref: { file: `${ref}.ts` },
      schema_version: '1.0',
    },
    ...extra,
  };
}

async function start(projectId: string, origin: string, at: number): Promise<string> {
  const started = await startSyncSession(projectId, origin, at);
  if (started.kind !== 'started') {
    throw new Error('expected a new sync session');
  }
  return started.session.token;
}

/** Commits until completed (at most `cap` calls), all at the same instant. */
async function commitAll(
  projectId: string,
  token: string,
  at: number,
  windowLimit = 1000,
  cap = 100,
): Promise<{ result: Extract<CommitSyncResult, { kind: 'completed' }>; calls: number }> {
  for (let calls = 1; calls <= cap; calls++) {
    const result = await commitSync(projectId, token, { actor: ACTOR, at, windowLimit, identityTtlMs: TTL_MS });
    if (result.kind === 'completed') {
      return { result, calls };
    }
    if (result.kind === 'gone') {
      throw new Error(`session gone: ${result.reason}`);
    }
  }
  throw new Error(`commit did not converge within ${cap} calls`);
}

async function runSync(
  projectId: string,
  origin: string,
  at: number,
  observations: Array<ObservationInput>,
  windowLimit = 1000,
) {
  const token = await start(projectId, origin, at);
  const appended = await appendSyncChunk(projectId, token, observations, at);
  if (appended.kind !== 'ok') {
    throw new Error('chunk rejected');
  }
  return { token, appended: appended.received, ...(await commitAll(projectId, token, at, windowLimit)) };
}

async function testCaseIdByRef(projectId: string, origin: string): Promise<Map<string, string>> {
  const rows = await db
    .select({
      ref: testCaseIdentities.externalRef,
      id: testCaseIdentities.testCaseId,
      origin: testCaseIdentities.origin,
    })
    .from(testCaseIdentities)
    .where(eq(testCaseIdentities.projectId, projectId));
  return new Map(rows.filter((r) => r.origin === origin).map((r) => [r.ref, r.id]));
}

describe('sessions', () => {
  it('one active session per (project, origin); a lapsed one is replaced', async () => {
    const projectId = await insertProject(organizationId);
    const first = await start(projectId, 'ci', BASE);
    expect(await startSyncSession(projectId, 'ci', BASE + 1)).toEqual({ kind: 'duplicate' });
    expect((await startSyncSession(projectId, 'other', BASE + 1)).kind).toBe('started');
    const later = BASE + SYNC_SESSION_SLIDING_MS;
    expect((await startSyncSession(projectId, 'ci', later)).kind).toBe('started');
    const [old] = await db.select().from(syncSessions).where(eq(syncSessions.token, first));
    expect(old?.status).toBe('expired');
  });

  it('chunk/commit on a lapsed session: 410 expired (and the session is expired); unknown token: not_found', async () => {
    const projectId = await insertProject(organizationId);
    const token = await start(projectId, 'ci', BASE);
    const late = BASE + SYNC_SESSION_SLIDING_MS;
    expect(await appendSyncChunk(projectId, token, [obs('a', 'f')], late)).toEqual({ kind: 'gone', reason: 'expired' });
    expect(await appendSyncChunk(projectId, token, [obs('a', 'f')], late)).toEqual({
      kind: 'gone',
      reason: 'not_active',
    });
    expect(
      await commitSync(projectId, 'syn_unknown', { actor: ACTOR, at: late, windowLimit: 10, identityTtlMs: TTL_MS }),
    ).toEqual({
      kind: 'gone',
      reason: 'not_found',
    });
  });

  it('chunk slides the expiry', async () => {
    const projectId = await insertProject(organizationId);
    const token = await start(projectId, 'ci', BASE);
    await appendSyncChunk(projectId, token, [obs('a', 'f')], BASE + 1000);
    const [row] = await db.select().from(syncSessions).where(eq(syncSessions.token, token));
    expect(row?.expiresAt).toBe(BASE + 1000 + SYNC_SESSION_SLIDING_MS);
  });
});

describe('chunk (committed-JOIN fence)', () => {
  it('compares with committed sessions and itself only; an expired session never counts', async () => {
    const projectId = await insertProject(organizationId);
    await runSync(projectId, 'ci', BASE, [obs('committed', 'f1')]);
    const abandoned = await start(projectId, 'ci', BASE + 10);
    await appendSyncChunk(projectId, abandoned, [obs('abandoned', 'f1')], BASE + 10);

    const at = BASE + 10 + SYNC_SESSION_SLIDING_MS;
    const token = await start(projectId, 'ci', at);
    const result = await appendSyncChunk(
      projectId,
      token,
      [obs('committed', 'f1'), obs('abandoned', 'f1'), obs('committed', 'f1')],
      at,
    );
    expect(result).toEqual({
      kind: 'ok',
      received: [
        { externalRef: 'committed', outcome: 'duplicate' },
        { externalRef: 'abandoned', outcome: 'inserted' },
        { externalRef: 'committed', outcome: 'duplicate' },
      ],
    });
    const again = await appendSyncChunk(projectId, token, [obs('abandoned', 'f1')], at);
    expect(again.kind === 'ok' && again.received[0]?.outcome).toBe('duplicate');
  });

  it('500 distinct refs in one chunk (D1 bound-parameter limit) and a 500-row commit', async () => {
    const projectId = await insertProject(organizationId);
    const observations = Array.from({ length: 500 }, (_, i) => obs(`ref-${i}`, 'f'));
    const { appended, result } = await runSync(projectId, 'ci', BASE, observations);
    expect(appended.filter((r) => r.outcome === 'inserted')).toHaveLength(500);
    expect(result.mappings.filter((m) => m.outcome === 'created')).toHaveLength(500);
    const again = await runSync(projectId, 'ci', BASE + 1, observations);
    expect(again.appended.every((r) => r.outcome === 'duplicate')).toBe(true);
    expect(again.result.mappings.every((m) => m.outcome === 'unchanged')).toBe(true);
  });
});

describe('commit', () => {
  it('creates machine drafts that mirror the observation, then mirrors changes, drifts human rows, stales missing refs', async () => {
    const projectId = await insertProject(organizationId);
    const first = await runSync(projectId, 'ci', BASE, [
      obs('a', 'a1', { category: 'boundary' }),
      obs('b', 'b1'),
      obs('c', 'c1'),
    ]);
    expect(first.result.staledCount).toBe(0);
    expect(first.result.mappings.map((m) => [m.externalRef, m.outcome])).toEqual([
      ['a', 'created'],
      ['b', 'created'],
      ['c', 'created'],
    ]);
    const ids = await testCaseIdByRef(projectId, 'ci');
    const a = await getTestCase(projectId, ids.get('a') ?? '');
    expect(a).toMatchObject({
      title: 'title a a1',
      given: 'given a1',
      category: 'boundary',
      status: 'draft',
      ownership: 'machine',
      mirrorOrigin: 'ci',
      createdOrigin: 'ci',
      fingerprint: 'a1',
      parameters: [{ inputs: { n: 1 }, expected: 'a1' }],
      sourceRef: { file: 'a.ts' },
      version: 1,
      isStale: false,
    });
    const imported = await db
      .select()
      .from(testCaseHistory)
      .where(inArray(testCaseHistory.testCaseId, [...ids.values()]));
    expect(imported.map((h) => [h.action, h.actor])).toEqual(Array.from({ length: 3 }, () => ['imported', ACTOR]));

    // b becomes human-owned; the next sync changes a and b, and no longer reports c.
    await updateTestCase(projectId, ids.get('b') ?? '', 'user:u', 1, { title: 'human title' });
    const second = await runSync(projectId, 'ci', BASE + DAY_MS, [obs('a', 'a2'), obs('b', 'b2'), obs('d', 'd1')]);
    expect(second.result.staledCount).toBe(1);
    expect(second.result.mappings.map((m) => [m.externalRef, m.outcome])).toEqual([
      ['a', 'updated'],
      ['b', 'updated'],
      ['d', 'created'],
    ]);
    expect(await getTestCase(projectId, ids.get('a') ?? '')).toMatchObject({ fingerprint: 'a2', given: 'given a2' });
    expect(await getTestCase(projectId, ids.get('b') ?? '')).toMatchObject({
      title: 'human title',
      fingerprint: 'b1',
      drift: true,
    });
    expect(await getTestCase(projectId, ids.get('c') ?? '')).toMatchObject({ isStale: true });

    const status = await getSyncStatus(projectId);
    expect(status).toEqual({
      origins: [{ origin: 'ci', lastCommittedAt: BASE + DAY_MS, lastSummary: { created: 1, changed: 3, staled: 1 } }],
      current: { unreviewed: 3, drift: 1, stale: 1 },
    });

    // A committed session answers the same result again.
    const repeat = await commitSync(projectId, second.token, {
      actor: ACTOR,
      at: BASE + 2 * DAY_MS,
      windowLimit: 1000,
      identityTtlMs: TTL_MS,
    });
    expect(repeat).toEqual(second.result);
  });

  it('step 7 rollup matches computeCanonicalIsStale', async () => {
    const projectId = await insertProject(organizationId);
    const at = BASE + 200 * DAY_MS;
    const cases: Array<Array<{ isStale: boolean; lastSeenAt: number | null }>> = [
      [],
      [{ isStale: true, lastSeenAt: at - DAY_MS }],
      [
        { isStale: true, lastSeenAt: at - DAY_MS },
        { isStale: false, lastSeenAt: at - 2 * DAY_MS },
      ],
      [{ isStale: true, lastSeenAt: at - TTL_MS - 1 }],
      [
        { isStale: true, lastSeenAt: at - DAY_MS },
        { isStale: false, lastSeenAt: at - TTL_MS },
      ],
      [{ isStale: false, lastSeenAt: null }],
    ];
    const ids: Array<string> = [];
    for (const [index, identities] of cases.entries()) {
      const id = crypto.randomUUID();
      ids.push(id);
      await db.insert(testCases).values({
        id,
        projectId,
        title: 't',
        category: 'normal',
        given: 'g',
        when: 'w',
        then: 't',
        ownership: 'machine',
        createdOrigin: 'old',
        isStale: index % 2,
        createdAt: 1,
      });
      for (const [n, identity] of identities.entries()) {
        await db.insert(testCaseIdentities).values({
          id: crypto.randomUUID(),
          testCaseId: id,
          projectId,
          origin: `old-${n}`,
          externalRef: `ref-${index}`,
          isStale: identity.isStale ? 1 : 0,
          lastSeenSyncToken: identity.lastSeenAt === null ? null : 'old-token',
          lastSeenAt: identity.lastSeenAt,
          createdAt: 1,
        });
      }
    }
    await runSync(projectId, 'fresh', at, [obs('unrelated', 'f')]);
    for (const id of ids) {
      const identities = await db.select().from(testCaseIdentities).where(eq(testCaseIdentities.testCaseId, id));
      const expected = computeCanonicalIsStale(
        identities.map((i) => ({ isStale: i.isStale !== 0, lastSeenAt: i.lastSeenAt })),
        at,
        TTL_MS,
      );
      expect((await getTestCase(projectId, id))?.isStale).toBe(expected);
    }
  });
});

/** Everything a commit decides, without ids, tokens or row order. */
async function snapshot(projectId: string, token: string) {
  const rows = await db
    .select({ tc: testCases, identity: testCaseIdentities })
    .from(testCases)
    .innerJoin(testCaseIdentities, eq(testCaseIdentities.testCaseId, testCases.id))
    .where(eq(testCases.projectId, projectId))
    .orderBy(asc(testCaseIdentities.externalRef));
  const history = await db
    .select({ testCaseId: testCaseHistory.testCaseId, action: testCaseHistory.action })
    .from(testCaseHistory)
    .innerJoin(testCases, eq(testCases.id, testCaseHistory.testCaseId))
    .where(eq(testCases.projectId, projectId));
  const [session] = await db.select().from(syncSessions).where(eq(syncSessions.token, token));
  return {
    rows: rows.map(({ tc, identity }) => {
      const { id: _id, projectId: _p, ...columns } = tc;
      return {
        ref: identity.externalRef,
        columns,
        identity: {
          isStale: identity.isStale,
          lastSeenAt: identity.lastSeenAt,
          seenByThisSync: identity.lastSeenSyncToken === token,
          createdAt: identity.createdAt,
        },
        history: history
          .filter((h) => h.testCaseId === tc.id)
          .map((h) => h.action)
          .sort(),
      };
    }),
    counts: [session?.createdCount, session?.changedCount, session?.staledCount, session?.status],
  };
}

describe('status', () => {
  it('reports the latest committed session per origin (sorted), ignoring active and expired sessions', async () => {
    const projectId = await insertProject(organizationId);
    const otherProjectId = await insertProject(organizationId);
    const row = (token: string, origin: string, status: string, committedAt: number | null, n: number) => ({
      token,
      projectId,
      origin,
      status,
      startedAt: BASE,
      expiresAt: BASE + DAY_MS,
      committedAt,
      createdCount: n,
      changedCount: n + 1,
      staledCount: n + 2,
    });
    const rows = [
      ...Array.from({ length: 60 }, (_, i) => [
        row(`b-${i}`, 'b-ci', 'committed', BASE + i * 1000, i),
        row(`a-${i}`, 'a.nightly', 'committed', BASE + i * 2000, 100 + i),
      ]).flat(),
      row('b-newer-expired', 'b-ci', 'expired', null, 900),
      row('a-active', 'a.nightly', 'active', null, 901),
      row('c-only-active', 'c', 'active', null, 902),
      { ...row('other-project', 'b-ci', 'committed', BASE + 10_000_000, 903), projectId: otherProjectId },
    ];
    // 10 bound parameters per row: D1 allows 100 per statement.
    for (let i = 0; i < rows.length; i += 9) {
      await db.insert(syncSessions).values(rows.slice(i, i + 9));
    }

    expect((await getSyncStatus(projectId)).origins).toEqual([
      {
        origin: 'a.nightly',
        lastCommittedAt: BASE + 59 * 2000,
        lastSummary: { created: 159, changed: 160, staled: 161 },
      },
      { origin: 'b-ci', lastCommittedAt: BASE + 59 * 1000, lastSummary: { created: 59, changed: 60, staled: 61 } },
    ]);
    expect(await getSyncStatus(await insertProject(organizationId))).toEqual({
      origins: [],
      current: { unreviewed: 0, drift: 0, stale: 0 },
    });
  });
});

describe('commit windowing', () => {
  async function scenario(windowLimit: number) {
    const projectId = await insertProject(organizationId);
    const firstRefs = Array.from({ length: 10 }, (_, i) =>
      obs(`r${i}`, 'v1', i % 3 === 0 ? { category: 'abnormal' } : {}),
    );
    await runSync(projectId, 'ci', BASE, firstRefs);
    const ids = await testCaseIdByRef(projectId, 'ci');
    for (const ref of ['r4', 'r5']) {
      await db
        .update(testCases)
        .set({ ownership: 'human' })
        .where(eq(testCases.id, ids.get(ref) ?? ''));
    }
    const secondRefs = [
      ...Array.from({ length: 12 }, (_, i) => obs(`r${i + 3}`, i < 3 ? 'v2' : 'v1')),
      obs('n1', 'v1', { category: 'error_handling' }),
    ];
    const second = await runSync(projectId, 'ci', BASE + DAY_MS, secondRefs, windowLimit);
    return {
      calls: second.calls,
      response: {
        staledCount: second.result.staledCount,
        mappings: second.result.mappings.map((m) => [m.externalRef, m.outcome]),
      },
      state: await snapshot(projectId, second.token),
    };
  }

  it('B-24: a small window (steps 0–2 included) gives the same responses and DB state as one unbounded run', async () => {
    const unbounded = await scenario(1000);
    const windowed = await scenario(2);
    expect(unbounded.calls).toBe(1);
    expect(windowed.calls).toBeGreaterThan(1);
    expect(windowed.response).toEqual(unbounded.response);
    expect(windowed.state).toEqual(unbounded.state);
  });

  describe('step 6 convergence (livelock regression)', () => {
    const N = 5;
    const SMALL_WINDOW = 2;
    const HARD_CAP = 10;

    async function driftEligible() {
      const projectId = await insertProject(organizationId);
      const refs = Array.from({ length: N }, (_, i) => `ext-drift-${i}`);
      await runSync(
        projectId,
        'discovery-v1',
        BASE,
        refs.map((ref) => obs(ref, `fp-v1-${ref}`)),
      );
      const ids = [...(await testCaseIdByRef(projectId, 'discovery-v1')).values()];
      await db.update(testCases).set({ ownership: 'human' }).where(inArray(testCases.id, ids));
      const token = await start(projectId, 'discovery-v1', BASE + 10_000);
      await appendSyncChunk(
        projectId,
        token,
        refs.map((ref) => obs(ref, `fp-v2-${ref}`)),
        BASE + 10_000,
      );
      return { projectId, refs, ids, token };
    }

    it(`more than the window (${N} rows, window ${SMALL_WINDOW}) of drift targets converges within ${HARD_CAP} calls`, async () => {
      const { projectId, ids, token } = await driftEligible();
      const { calls } = await commitAll(projectId, token, BASE + 10_001, SMALL_WINDOW, HARD_CAP);
      expect(calls).toBeLessThanOrEqual(HARD_CAP);
      const rows = await db.select({ drift: testCases.drift }).from(testCases).where(inArray(testCases.id, ids));
      expect(rows.filter((r) => r.drift === 1)).toHaveLength(N);
    });

    it('an unchanged resync does not touch system_updated_at of rows that already have drift', async () => {
      const { projectId, refs, ids, token } = await driftEligible();
      await commitAll(projectId, token, BASE + 10_001);
      const before = await db
        .select({ id: testCases.id, at: testCases.systemUpdatedAt, drift: testCases.drift })
        .from(testCases)
        .where(inArray(testCases.id, ids));
      expect(before.every((r) => r.drift === 1)).toBe(true);
      await runSync(
        projectId,
        'discovery-v1',
        BASE + 100_000,
        refs.map((ref) => obs(ref, `fp-v2-${ref}`)),
      );
      const after = await db
        .select({ id: testCases.id, at: testCases.systemUpdatedAt })
        .from(testCases)
        .where(inArray(testCases.id, ids));
      expect(new Map(after.map((r) => [r.id, r.at]))).toEqual(new Map(before.map((r) => [r.id, r.at])));
    });
  });
});

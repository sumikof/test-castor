// Maintenance run against D1: observation retention (B-25 keeps the same rows as the legacy ROW_NUMBER
// query), sync session sweep, expired UI sessions, sync work data and the summary line.
import { sessions, syncSeen, syncSessions, syncStaging, testCaseObservations, testCases, users } from '@schema';
import { db, eq, sql } from 'void/db';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { runMaintenance } from '../../src/server/maintenance';
import { insertOrganization, insertProject, testCaseRow } from './fixtures';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const RETENTION_MS = 90 * DAY_MS;

let organizationId: string;
let projectId: string;

beforeAll(async () => {
  organizationId = await insertOrganization();
  projectId = await insertProject(organizationId);
});

async function session(token: string, status: 'active' | 'committed' | 'expired', expiresAt = NOW + DAY_MS) {
  await db.insert(syncSessions).values({ token, projectId, origin: token, status, startedAt: 1, expiresAt });
}

async function observation(token: string, testCaseId: string | null, createdAt: number, origin = 'ci') {
  const id = crypto.randomUUID();
  await db.insert(testCaseObservations).values({
    id,
    testCaseId,
    externalRef: `ref-${id}`,
    projectId,
    fingerprint: id,
    observed: '{}',
    syncToken: token,
    origin,
    createdAt,
  });
  return id;
}

/** The legacy (pre-B-25) selection of purgeable observations. */
async function legacyPurgeable(cutoff: number): Promise<Array<string>> {
  const rows = await db.all<{ id: string }>(sql`
    SELECT o.id AS id FROM test_case_observations o
    JOIN sync_sessions s ON s.token = o.sync_token
    WHERE s.status = 'committed' AND o.created_at < ${cutoff}
      AND o.id NOT IN (
        SELECT id FROM (
          SELECT o2.id AS id, ROW_NUMBER() OVER (
            PARTITION BY o2.test_case_id, o2.origin ORDER BY o2.created_at DESC, o2.id DESC
          ) AS rn
          FROM test_case_observations o2 JOIN sync_sessions s2 ON s2.token = o2.sync_token
          WHERE s2.status = 'committed'
        ) WHERE rn = 1
      )`);
  return rows.map((r) => r.id).sort();
}

async function observationIds(): Promise<Array<string>> {
  const rows = await db.select({ id: testCaseObservations.id }).from(testCaseObservations);
  return rows.map((r) => r.id).sort();
}

describe('runMaintenance', () => {
  it('purges what the legacy query purged, in small batches, and logs one maintenance_run line', async () => {
    const old = NOW - RETENTION_MS - DAY_MS;
    await session('committed-1', 'committed');
    await session('open-1', 'active');
    const tcs = [testCaseRow(projectId), testCaseRow(projectId)];
    for (const tc of tcs) {
      await db.insert(testCases).values(tc);
    }
    const [a = '', b = ''] = tcs.map((tc) => tc.id ?? '');
    // a/ci: three old committed rows (two purgeable) and one with an equal created_at tie.
    for (const createdAt of [old - 3, old - 2, old - 1, old - 1]) {
      await observation('committed-1', a, createdAt);
    }
    await observation('committed-1', a, old - 5, 'other'); // newest of (a, other): kept
    await observation('committed-1', b, old - 9); // older than b's recent one: purged
    await observation('committed-1', b, NOW - DAY_MS); // recent: kept
    await observation('committed-1', null, old - 7);
    await observation('committed-1', null, old - 6);
    await observation('open-1', a, old - 100); // uncommitted: never purged

    const cutoff = NOW - RETENTION_MS;
    const expectedPurged = await legacyPurgeable(cutoff);
    expect(expectedPurged).toHaveLength(5);
    const before = await observationIds();

    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const summary = await runMaintenance({
      at: NOW,
      observationRetentionMs: RETENTION_MS,
      limits: {
        purgeBatch: 2,
        purgeMaxIterations: 10,
        abandonedBatch: 500,
        abandonedMaxIterations: 100,
        uiSessionBatch: 500,
        uiSessionMaxIterations: 50,
        workdataBatch: 500,
        workdataMaxIterations: 50,
        syncSessionBatch: 500,
        syncSessionMaxIterations: 50,
      },
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({ level: 'info', msg: 'maintenance_run', ...summary });
    log.mockRestore();

    expect(summary).toMatchObject({
      observations_purged: 5,
      observations_purge_iterations: 3,
    });
    expect(await observationIds()).toEqual(before.filter((id) => !expectedPurged.includes(id)));
    expect(await legacyPurgeable(cutoff)).toEqual([]);
  });

  it('sweeps lapsed sync sessions, deletes expired UI sessions and dead sessions’ work data', async () => {
    await session('lapsed', 'active', NOW - 1);
    await session('dead', 'expired');
    await session('live', 'active');
    await db.insert(syncSeen).values([
      { syncToken: 'dead', externalRef: 'x' },
      { syncToken: 'lapsed', externalRef: 'y' },
      { syncToken: 'live', externalRef: 'z' },
    ]);
    await db.insert(syncStaging).values({ syncToken: 'dead', externalRef: 'x', newTestCaseId: 'n' });
    const userId = crypto.randomUUID();
    await db.insert(users).values({
      id: userId,
      organizationId,
      email: `${userId}@example.com`,
      displayName: 'u',
      role: 'viewer',
      createdAt: 1,
      updatedAt: 1,
    });
    await db.insert(sessions).values([
      { id: 'expired-1', userId, expiresAt: NOW, createdAt: 1 },
      { id: 'expired-2', userId, expiresAt: NOW - 1, createdAt: 1 },
      { id: 'valid', userId, expiresAt: NOW + 1, createdAt: 1 },
    ]);

    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const summary = await runMaintenance({
      at: NOW,
      observationRetentionMs: RETENTION_MS,
      limits: {
        purgeBatch: 500,
        purgeMaxIterations: 100,
        abandonedBatch: 500,
        abandonedMaxIterations: 100,
        uiSessionBatch: 1,
        uiSessionMaxIterations: 50,
        workdataBatch: 1,
        workdataMaxIterations: 50,
        syncSessionBatch: 500,
        syncSessionMaxIterations: 50,
      },
    });
    log.mockRestore();

    expect(summary).toMatchObject({
      sync_sessions_expired: 1,
      ui_sessions_deleted: 2,
      ui_session_iterations: 3,
    });
    // Work data of committed-1 (first test) has none; dead + lapsed: 2 seen + 1 staging rows.
    expect(summary.sync_workdata_purged).toBe(3);
    const [lapsed] = await db.select().from(syncSessions).where(eq(syncSessions.token, 'lapsed'));
    expect(lapsed?.status).toBe('expired');
    expect(await db.select().from(syncSeen)).toEqual([{ syncToken: 'live', externalRef: 'z' }]);
    expect(await db.select({ id: sessions.id }).from(sessions)).toEqual([{ id: 'valid' }]);
    expect(Object.keys(summary.table_counts)).toEqual([
      'organizations',
      'users',
      'sessions',
      'projects',
      'test_cases',
      'test_case_identities',
      'test_case_observations',
      'test_case_history',
      'sync_sessions',
      'sync_staging',
      'api_tokens',
    ]);
    expect(summary.table_counts.sessions).toBe(1);
  });

  it('deletes old sync sessions nothing reads any more, keeping the latest per origin and referenced ones', async () => {
    const sweepProjectId = await insertProject(organizationId);
    const old = NOW - RETENTION_MS - DAY_MS;
    const row = (token: string, origin: string, status: 'active' | 'committed' | 'expired', at: number) => ({
      token,
      projectId: sweepProjectId,
      origin,
      status,
      startedAt: at - 1000,
      expiresAt: at + 1000,
      committedAt: status === 'committed' ? at : null,
    });
    const rows = [
      row('ci-old-1', 'ci', 'committed', old - 3), // purged
      row('ci-old-2', 'ci', 'committed', old - 2), // purged
      row('ci-old-observed', 'ci', 'committed', old - 1), // kept: an observation refers to it
      row('ci-recent', 'ci', 'committed', NOW - DAY_MS), // kept: within retention (and latest of ci)
      row('nightly-latest', 'nightly', 'committed', old), // kept: latest of nightly, however old
      row('nightly-older', 'nightly', 'committed', old - 10), // purged
      row('expired-old', 'ci', 'expired', old), // purged
      row('expired-old-seen', 'ci', 'expired', old), // kept: work data left (FK)
      row('expired-recent', 'ci', 'expired', NOW - DAY_MS), // kept: within retention
      row('active-lapsed', 'other', 'active', old), // purged: the lazy-expiry sweep expires it first
      row('active-open', 'other-open', 'active', NOW), // kept: still open
    ];
    // 7 bound parameters per row: D1 allows 100 per statement.
    await db.insert(syncSessions).values(rows);
    await db.insert(testCaseObservations).values({
      id: crypto.randomUUID(),
      testCaseId: null,
      externalRef: 'ref-observed',
      projectId: sweepProjectId,
      fingerprint: 'f',
      observed: '{}',
      syncToken: 'ci-old-observed',
      origin: 'ci',
      createdAt: NOW - DAY_MS,
    });
    await db.insert(syncSeen).values({ syncToken: 'expired-old-seen', externalRef: 'x' });

    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const summary = await runMaintenance({
      at: NOW,
      observationRetentionMs: RETENTION_MS,
      limits: {
        purgeBatch: 500,
        purgeMaxIterations: 100,
        abandonedBatch: 500,
        abandonedMaxIterations: 100,
        uiSessionBatch: 500,
        uiSessionMaxIterations: 50,
        // The work-data purge does not run here, so the sweep meets a session that still has some.
        workdataBatch: 500,
        workdataMaxIterations: 0,
        syncSessionBatch: 2,
        syncSessionMaxIterations: 10,
      },
    });
    log.mockRestore();

    expect(summary).toMatchObject({ sync_sessions_purged: 5, sync_sessions_purge_iterations: 3 });
    const left = await db
      .select({ token: syncSessions.token })
      .from(syncSessions)
      .where(eq(syncSessions.projectId, sweepProjectId));
    expect(left.map((r) => r.token).sort()).toEqual([
      'active-open',
      'ci-old-observed',
      'ci-recent',
      'expired-old-seen',
      'expired-recent',
      'nightly-latest',
    ]);
  });

  it('purges observations of sync sessions that never committed once expiry + retention has passed (C2-01)', async () => {
    const abandonProjectId = await insertProject(organizationId);
    const old = NOW - RETENTION_MS - DAY_MS;
    const row = (token: string, status: 'active' | 'expired' | 'committed', expiresAt: number) => ({
      token,
      projectId: abandonProjectId,
      origin: token,
      status,
      startedAt: expiresAt - 1000,
      expiresAt,
    });
    await db.insert(syncSessions).values([
      row('abandoned-old', 'expired', old),
      row('lapsed-old', 'active', old),
      row('abandoned-recent', 'expired', NOW - DAY_MS),
      row('open', 'active', NOW + DAY_MS),
      // Control (C3-12): committed long ago, so its expires_at is as old as the abandoned ones.
      { ...row('committed-old', 'committed', old), committedAt: old - 500 },
    ]);
    const observe = async (token: string, n: number) => {
      for (let i = 0; i < n; i++) {
        await db.insert(testCaseObservations).values({
          id: crypto.randomUUID(),
          testCaseId: null,
          externalRef: `${token}-${i}`,
          projectId: abandonProjectId,
          fingerprint: 'f',
          observed: '{}',
          syncToken: token,
          origin: token,
          createdAt: old - 1000,
        });
      }
    };
    await observe('abandoned-old', 3);
    await observe('lapsed-old', 2);
    await observe('abandoned-recent', 1);
    await observe('open', 1);
    // The committed session's observation is recent (inside retention), so only the abandoned-session
    // purge could remove it - and must not: committed data is never "abandoned".
    await db.insert(testCaseObservations).values({
      id: crypto.randomUUID(),
      testCaseId: null,
      externalRef: 'committed-old-0',
      projectId: abandonProjectId,
      fingerprint: 'f',
      observed: '{}',
      syncToken: 'committed-old',
      origin: 'committed-old',
      createdAt: NOW - DAY_MS,
    });

    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const summary = await runMaintenance({
      at: NOW,
      observationRetentionMs: RETENTION_MS,
      limits: {
        purgeBatch: 500,
        purgeMaxIterations: 100,
        abandonedBatch: 2,
        abandonedMaxIterations: 10,
        uiSessionBatch: 500,
        uiSessionMaxIterations: 50,
        workdataBatch: 500,
        workdataMaxIterations: 50,
        syncSessionBatch: 500,
        syncSessionMaxIterations: 50,
      },
    });
    log.mockRestore();

    expect(summary).toMatchObject({ abandoned_observations_purged: 5, abandoned_observations_iterations: 3 });
    const observed = await db
      .select({ token: testCaseObservations.syncToken })
      .from(testCaseObservations)
      .where(eq(testCaseObservations.projectId, abandonProjectId));
    expect(observed.map((r) => r.token).sort()).toEqual(['abandoned-recent', 'committed-old', 'open']);
    // With their observations gone, the same run's sweep deletes the old abandoned sessions.
    const left = await db
      .select({ token: syncSessions.token })
      .from(syncSessions)
      .where(eq(syncSessions.projectId, abandonProjectId));
    expect(left.map((r) => r.token).sort()).toEqual(['abandoned-recent', 'committed-old', 'open']);
  });
});

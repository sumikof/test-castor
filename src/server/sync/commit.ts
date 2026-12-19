// E30: commit of a sync session (sync-protocol "commit", steps 0–8). Every step is set-based SQL and
// bounded by the commit window: a call that hits the window answers 202 and the client calls again.
// Every windowed statement excludes the rows it already handled, so repeated calls converge, and the
// final result is the same as a single unbounded run (B-24: steps 0–2 are windowed too).
import {
  syncSeen,
  syncSessions,
  syncStaging,
  testCaseHistory,
  testCaseIdentities,
  testCaseObservations,
  testCases,
} from '@schema';
import type { SyncSessionRow } from '@schema';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { and, db, eq, sql } from 'void/db';
import type { SQL } from 'void/db';
import { classifySyncMappings } from '../../domain/sync-commit';
import type { SyncMapping } from '../../domain/sync-commit';
import { CATEGORIES } from '../../schemas/enums';
import type { Category } from '../../schemas/enums';
import { batchChanges, chunk, maxRowsPerInsert } from '../db-utils';
import { loadSyncSession, touchSyncSession } from './sessions';
import type { SessionGoneReason } from './sessions';

export interface CommitOptions {
  /** History actor of the created test cases (`token:<id>`). */
  actor: string;
  at: number;
  windowLimit: number;
  identityTtlMs: number;
}

export type CommitSyncResult =
  | { kind: 'gone'; reason: SessionGoneReason }
  | { kind: 'in_progress' }
  | { kind: 'completed'; staledCount: number; mappings: Array<SyncMapping> };

/**
 * Runs one window of the commit. Gone sessions: unknown token → not_found, lapsed → expired, expired →
 * not_active. A committed session answers its stored result again (idempotent).
 */
export async function commitSync(projectId: string, token: string, options: CommitOptions): Promise<CommitSyncResult> {
  const loaded = await loadSyncSession(projectId, token, options.at);
  if (loaded.kind === 'gone') {
    return loaded;
  }
  if (loaded.kind === 'active') {
    await touchSyncSession(token, options.at);
    if (await runCommitWindow(loaded.session, options)) {
      return { kind: 'in_progress' };
    }
  }
  const staledCount = await finalizeSync(loaded.session, options.at);
  return { kind: 'completed', staledCount, mappings: await syncMappings(loaded.session) };
}

/** Correlated subquery: `expr` of the latest observation of the ref behind the committed-JOIN fence. */
function latestOfRef(session: SyncSessionRow, externalRef: SQLiteColumn, expr: SQL): SQL {
  return sql`(
    SELECT ${expr} FROM test_case_observations o
    JOIN sync_sessions ss ON ss.token = o.sync_token AND (ss.status = 'committed' OR ss.token = ${session.token})
    WHERE o.project_id = ${session.projectId} AND o.origin = ${session.origin} AND o.external_ref = ${externalRef}
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT 1
  )`;
}

/**
 * Correlated subquery: `expr` of the latest observation (committed sessions or this one) of the
 * session's origin for the `test_cases` row of the enclosing statement.
 */
function latestOfTestCase(session: SyncSessionRow, expr: SQL): SQL {
  return sql`(
    SELECT ${expr} FROM test_case_observations o
    JOIN test_case_identities i
      ON i.external_ref = o.external_ref AND i.origin = ${session.origin} AND i.project_id = ${session.projectId}
    JOIN sync_sessions ss ON ss.token = o.sync_token AND (ss.status = 'committed' OR ss.token = ${session.token})
    WHERE i.test_case_id = test_cases.id AND o.origin = ${session.origin} AND o.project_id = ${session.projectId}
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT 1
  )`;
}

/**
 * Step 7 rollup (domain `computeCanonicalIsStale`): all live identities stale, and at least one live.
 * Correlated on `test_cases.id`. Also read by the list for approved cases, which the rollup itself
 * never writes (the page-only 観測なし filter, I-30).
 */
export function rollupIsStale(at: number, identityTtlMs: number): SQL {
  const cutoff = at - identityTtlMs;
  return sql`(
    NOT EXISTS (
      SELECT 1 FROM test_case_identities i
      WHERE i.test_case_id = test_cases.id AND i.is_stale = 0 AND i.last_seen_at > ${cutoff}
    )
    AND EXISTS (
      SELECT 1 FROM test_case_identities i WHERE i.test_case_id = test_cases.id AND i.last_seen_at > ${cutoff}
    )
  )`;
}

function isCategory(value: string | null): value is Category {
  return CATEGORIES.some((category) => category === value);
}

/** Steps 0–8 for at most `windowLimit` rows per step. True when more work remains (answer 202). */
async function runCommitWindow(session: SyncSessionRow, options: CommitOptions): Promise<boolean> {
  const staged = await stageNewRefs(session, options.windowLimit);
  const created = await createStagedTestCases(session, options);
  if (staged >= options.windowLimit || created >= options.windowLimit) {
    return true;
  }
  const { projectId: pid, origin, token } = session;
  const { at, windowLimit } = options;
  const latestFingerprint = latestOfTestCase(session, sql`o.fingerprint`);
  const observed = (key: string) => latestOfTestCase(session, sql`json_extract(o.observed, ${`$.${key}`})`);
  const counts = await batchChanges([
    // Backfill: observations of this session get the test case of their identity.
    db
      .update(testCaseObservations)
      .set({
        testCaseId: sql`(
          SELECT i.test_case_id FROM test_case_identities i
          WHERE i.project_id = test_case_observations.project_id AND i.origin = test_case_observations.origin
            AND i.external_ref = test_case_observations.external_ref
        )`,
      })
      .where(sql`test_case_observations.sync_token = ${token} AND test_case_observations.test_case_id IS NULL`),
    // Step 3: identities seen by this session are live and not stale.
    db.update(testCaseIdentities).set({ lastSeenSyncToken: token, lastSeenAt: at, isStale: 0 }).where(sql`rowid IN (
        SELECT rowid FROM test_case_identities
        WHERE project_id = ${pid} AND origin = ${origin}
          AND external_ref IN (SELECT external_ref FROM sync_seen WHERE sync_token = ${token})
          AND (last_seen_sync_token IS NOT ${token} OR is_stale != 0)
        LIMIT ${windowLimit}
      )`),
    // Step 4: identities of the origin that this session did not see become stale (a seen identity
    // that step 3 has not reached yet in this window is not one of them).
    db.update(testCaseIdentities).set({ isStale: 1 }).where(sql`rowid IN (
        SELECT rowid FROM test_case_identities
        WHERE project_id = ${pid} AND origin = ${origin}
          AND last_seen_sync_token IS NOT NULL AND last_seen_sync_token != ${token} AND is_stale = 0
          AND external_ref NOT IN (SELECT external_ref FROM sync_seen WHERE sync_token = ${token})
        LIMIT ${windowLimit}
      )`),
    // Step 5: machine-owned test cases mirror the latest observation.
    db.update(testCases).set({
      title: observed('title'),
      given: observed('given'),
      when: observed('when'),
      then: observed('then'),
      parameters: observed('parameters'),
      fingerprint: latestFingerprint,
      confidence: latestOfTestCase(session, sql`o.confidence`),
      sourceRef: observed('source_ref'),
      systemUpdatedAt: at,
    }).where(sql`rowid IN (
        SELECT rowid FROM test_cases
        WHERE project_id = ${pid} AND ownership = 'machine' AND status != 'archived' AND mirror_origin = ${origin}
          AND fingerprint IS NOT ${latestFingerprint}
        LIMIT ${windowLimit}
      )`),
    // Step 6: human-owned test cases whose fingerprint differs get drift (once: `drift = 0`).
    db.update(testCases).set({ drift: 1, systemUpdatedAt: at }).where(sql`rowid IN (
        SELECT rowid FROM test_cases
        WHERE project_id = ${pid} AND ownership = 'human' AND status != 'archived' AND mirror_origin = ${origin}
          AND fingerprint IS NOT NULL AND fingerprint != ${latestFingerprint} AND drift = 0
        LIMIT ${windowLimit}
      )`),
  ]);
  // counts: [backfill, step 3, step 4, step 5, step 6]
  if (counts.slice(1).some((n) => n >= windowLimit)) {
    return true;
  }
  // Step 7 reads the identities: it runs once steps 3 and 4 are complete, so a windowed commit never
  // rolls up a half-updated state (same result and timestamps as one unbounded run).
  const [rolledUp = 0] = await batchChanges([
    db.update(testCases).set({ isStale: rollupIsStale(at, options.identityTtlMs), systemUpdatedAt: at })
      .where(sql`rowid IN (
        SELECT rowid FROM test_cases
        WHERE project_id = ${pid} AND status NOT IN ('approved', 'archived')
          AND is_stale != ${rollupIsStale(at, options.identityTtlMs)}
        LIMIT ${windowLimit}
      )`),
  ]);
  return rolledUp >= windowLimit;
}

/**
 * Step 0: refs observed by this session without an identity of the origin get a new test case id in
 * sync_staging (at most `windowLimit` per call). Returns how many were staged.
 */
async function stageNewRefs(session: SyncSessionRow, windowLimit: number): Promise<number> {
  const rows = await db
    .selectDistinct({ externalRef: testCaseObservations.externalRef })
    .from(testCaseObservations)
    .where(
      and(
        eq(testCaseObservations.projectId, session.projectId),
        eq(testCaseObservations.origin, session.origin),
        eq(testCaseObservations.syncToken, session.token),
        sql`NOT EXISTS (
          SELECT 1 FROM test_case_identities i
          WHERE i.project_id = ${session.projectId} AND i.origin = ${session.origin}
            AND i.external_ref = ${testCaseObservations.externalRef}
        )`,
        sql`NOT EXISTS (
          SELECT 1 FROM sync_staging s
          WHERE s.sync_token = ${session.token} AND s.external_ref = ${testCaseObservations.externalRef}
        )`,
      ),
    )
    .limit(windowLimit);
  const stagingRows = rows.map((row) => ({
    syncToken: session.token,
    externalRef: row.externalRef,
    newTestCaseId: crypto.randomUUID(),
  }));
  const [first, ...rest] = chunk(stagingRows, maxRowsPerInsert(syncStaging)).map((batch) =>
    db.insert(syncStaging).values(batch).onConflictDoNothing(),
  );
  if (first) {
    await batchChanges([first, ...rest]);
  }
  return rows.length;
}

/**
 * Steps 1–2: for staged refs still missing their canonical test case, `imported` history entry or
 * identity (at most `windowLimit` per call), inserts all three (each insert is a no-op where the row
 * exists). The canonical starts empty, machine-owned and draft, with the category of the ref's latest
 * observation (`normal` without one); steps 5 and 7 fill in the rest. Returns how many were handled.
 */
async function createStagedTestCases(session: SyncSessionRow, options: CommitOptions): Promise<number> {
  const { projectId, origin, token } = session;
  const rows = await db
    .select({
      externalRef: syncStaging.externalRef,
      testCaseId: syncStaging.newTestCaseId,
      category: sql<string | null>`${latestOfRef(session, syncStaging.externalRef, sql`o.category`)}`,
    })
    .from(syncStaging)
    .where(
      and(
        eq(syncStaging.syncToken, token),
        sql`(
          NOT EXISTS (SELECT 1 FROM test_cases t WHERE t.id = ${syncStaging.newTestCaseId})
          OR NOT EXISTS (
            SELECT 1 FROM test_case_history h WHERE h.test_case_id = ${syncStaging.newTestCaseId} AND h.action = 'imported'
          )
          OR NOT EXISTS (
            SELECT 1 FROM test_case_identities i
            WHERE i.project_id = ${projectId} AND i.origin = ${origin} AND i.external_ref = ${syncStaging.externalRef}
          )
        )`,
      ),
    )
    .limit(options.windowLimit);
  const { at, actor } = options;
  const canonicals = rows.map((row) => ({
    id: row.testCaseId,
    projectId,
    title: '',
    target: null,
    category: isCategory(row.category) ? row.category : 'normal',
    given: '',
    when: '',
    then: '',
    parameters: null,
    status: 'draft',
    isStale: 0,
    ownership: 'machine',
    mirrorOrigin: origin,
    drift: 0,
    fingerprint: null,
    version: 1,
    confidence: null,
    sourceRef: null,
    createdOrigin: origin,
    metadata: null,
    humanUpdatedAt: null,
    systemUpdatedAt: null,
    createdAt: at,
  }));
  const histories = rows.map((row) => ({
    id: crypto.randomUUID(),
    testCaseId: row.testCaseId,
    actor,
    action: 'imported',
    delta: '{}',
    createdAt: at,
  }));
  const identities = rows.map((row) => ({
    id: crypto.randomUUID(),
    testCaseId: row.testCaseId,
    projectId,
    origin,
    externalRef: row.externalRef,
    isStale: 0,
    lastSeenSyncToken: null,
    lastSeenAt: null,
    createdAt: at,
  }));
  const [first, ...rest] = [
    ...chunk(canonicals, maxRowsPerInsert(testCases)).map((batch) =>
      db.insert(testCases).values(batch).onConflictDoNothing(),
    ),
    ...chunk(histories, maxRowsPerInsert(testCaseHistory)).map((batch) =>
      db.insert(testCaseHistory).values(batch).onConflictDoNothing(),
    ),
    ...chunk(identities, maxRowsPerInsert(testCaseIdentities)).map((batch) =>
      db.insert(testCaseIdentities).values(batch).onConflictDoNothing(),
    ),
  ];
  if (first) {
    await batchChanges([first, ...rest]);
  }
  return rows.length;
}

/**
 * Step 8: marks the session committed with its summary, once (`status = 'active'` guard); returns the
 * stored staled count. Counts (legacy semantics, B-10/B-11): created = staged refs, changed = distinct
 * refs with an observation in this session, staled = identities of the origin last seen by another
 * session.
 */
async function finalizeSync(session: SyncSessionRow, at: number): Promise<number> {
  const { projectId, origin, token } = session;
  await db
    .update(syncSessions)
    .set({
      status: 'committed',
      committedAt: at,
      createdCount: sql`(SELECT COUNT(*) FROM sync_staging WHERE sync_token = ${token})`,
      changedCount: sql`(SELECT COUNT(DISTINCT external_ref) FROM test_case_observations WHERE sync_token = ${token})`,
      staledCount: sql`(
        SELECT COUNT(*) FROM test_case_identities
        WHERE project_id = ${projectId} AND origin = ${origin} AND last_seen_sync_token != ${token}
      )`,
    })
    .where(and(eq(syncSessions.token, token), eq(syncSessions.status, 'active')));
  const [row] = await db
    .select({ staledCount: syncSessions.staledCount })
    .from(syncSessions)
    .where(eq(syncSessions.token, token));
  return row?.staledCount ?? 0;
}

/** Mappings of every ref the session received, in the order they were first received. */
async function syncMappings(session: SyncSessionRow): Promise<Array<SyncMapping>> {
  const rows = await db
    .select({
      externalRef: syncSeen.externalRef,
      stagedTestCaseId: syncStaging.newTestCaseId,
      identityTestCaseId: testCaseIdentities.testCaseId,
      observed: sql<number>`EXISTS (
        SELECT 1 FROM test_case_observations o
        WHERE o.sync_token = ${session.token} AND o.external_ref = ${syncSeen.externalRef}
      )`,
    })
    .from(syncSeen)
    .leftJoin(
      syncStaging,
      and(eq(syncStaging.syncToken, syncSeen.syncToken), eq(syncStaging.externalRef, syncSeen.externalRef)),
    )
    .leftJoin(
      testCaseIdentities,
      and(
        eq(testCaseIdentities.projectId, session.projectId),
        eq(testCaseIdentities.origin, session.origin),
        eq(testCaseIdentities.externalRef, syncSeen.externalRef),
      ),
    )
    .where(eq(syncSeen.syncToken, session.token))
    .orderBy(sql`${syncSeen}.rowid`);
  return classifySyncMappings(rows.map((row) => ({ ...row, observed: row.observed !== 0 })));
}

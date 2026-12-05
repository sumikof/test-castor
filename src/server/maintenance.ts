// Periodic maintenance (crons/maintenance.ts, operations §4.1): observation retention, lazy-expiry
// sweep, observations of abandoned sync sessions, expired UI sessions, sync work data, old sync
// sessions and a table-count snapshot, logged as one JSON line.
import {
  apiTokens,
  organizations,
  projects,
  sessions,
  syncSeen,
  syncSessions,
  syncStaging,
  testCaseHistory,
  testCaseIdentities,
  testCaseObservations,
  testCases,
  users,
} from '@schema';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { and, count, db, eq, lte, sql } from 'void/db';
import { changesOf } from './db-utils';
import { log } from './log';

interface MaintenanceLimits {
  /** Rows per DELETE and DELETEs per run of the observation purge. */
  purgeBatch: number;
  purgeMaxIterations: number;
  /** Rows per DELETE and DELETEs per run of the purge of abandoned (expired) sessions' observations. */
  abandonedBatch: number;
  abandonedMaxIterations: number;
  uiSessionBatch: number;
  uiSessionMaxIterations: number;
  /** Rows per DELETE (of each table) and rounds per run of the sync work-data purge. */
  workdataBatch: number;
  workdataMaxIterations: number;
  /** Rows per DELETE and DELETEs per run of the sync session retention sweep. */
  syncSessionBatch: number;
  syncSessionMaxIterations: number;
}

const DEFAULT_MAINTENANCE_LIMITS: MaintenanceLimits = {
  purgeBatch: 500,
  purgeMaxIterations: 100,
  abandonedBatch: 500,
  abandonedMaxIterations: 100,
  uiSessionBatch: 500,
  uiSessionMaxIterations: 50,
  workdataBatch: 500,
  workdataMaxIterations: 50,
  syncSessionBatch: 500,
  syncSessionMaxIterations: 50,
};

/** Fields of the `maintenance_run` log line. */
export interface MaintenanceSummary {
  now: number;
  observations_purged: number;
  observations_purge_iterations: number;
  sync_sessions_expired: number;
  abandoned_observations_purged: number;
  abandoned_observations_iterations: number;
  ui_sessions_deleted: number;
  ui_session_iterations: number;
  sync_workdata_purged: number;
  sync_workdata_iterations: number;
  sync_sessions_purged: number;
  sync_sessions_purge_iterations: number;
  table_counts: Record<string, number>;
}

interface LoopResult {
  deleted: number;
  iterations: number;
}

/** Runs `step` until it reports `done` or `maxIterations` is reached. */
async function repeat(maxIterations: number, step: () => Promise<{ n: number; done: boolean }>): Promise<LoopResult> {
  const result: LoopResult = { deleted: 0, iterations: 0 };
  while (result.iterations < maxIterations) {
    const { n, done } = await step();
    result.deleted += n;
    result.iterations++;
    if (done) {
      break;
    }
  }
  return result;
}

/**
 * Deletes up to `batch` observations of committed sessions older than `cutoff`, never the newest
 * committed observation of a (test case, origin). B-25: "not the newest" is a correlated EXISTS on
 * ix_obs_tc_time instead of a ROW_NUMBER over every committed observation per DELETE.
 */
async function purgeObservationBatch(cutoff: number, batch: number): Promise<number> {
  const result = await db.delete(testCaseObservations).where(sql`rowid IN (
    SELECT o.rowid FROM test_case_observations o
    JOIN sync_sessions s ON s.token = o.sync_token
    WHERE s.status = 'committed' AND o.created_at < ${cutoff}
      AND EXISTS (
        SELECT 1 FROM test_case_observations newer
        JOIN sync_sessions ns ON ns.token = newer.sync_token
        WHERE ns.status = 'committed'
          AND newer.test_case_id IS o.test_case_id AND newer.origin = o.origin
          AND (newer.created_at > o.created_at OR (newer.created_at = o.created_at AND newer.id > o.id))
      )
    LIMIT ${batch}
  )`);
  return changesOf(result);
}

/** Expires every active sync session past its expiry (the lazy expiry's periodic counterpart). */
async function sweepExpiredSyncSessions(at: number): Promise<number> {
  const result = await db
    .update(syncSessions)
    .set({ status: 'expired' })
    .where(and(eq(syncSessions.status, 'active'), lte(syncSessions.expiresAt, at)));
  return changesOf(result);
}

/**
 * Deletes up to `batch` observations of sync sessions that never committed (C2-01): status `expired`
 * and expired before `cutoff` (expiry + retention). Every observation read joins a committed session
 * (or the session being committed), so nothing reads these rows; once they are gone the sync session
 * sweep can delete the session. Seeks ix_obs_project_token per expired session.
 */
async function purgeAbandonedObservationBatch(cutoff: number, batch: number): Promise<number> {
  const result = await db.delete(testCaseObservations).where(sql`rowid IN (
    SELECT o.rowid FROM sync_sessions s
    JOIN test_case_observations o ON o.project_id = s.project_id AND o.sync_token = s.token
    WHERE s.status = 'expired' AND s.expires_at < ${cutoff}
    LIMIT ${batch}
  )`);
  return changesOf(result);
}

async function deleteExpiredUiSessionBatch(at: number, batch: number): Promise<number> {
  const result = await db
    .delete(sessions)
    .where(sql`rowid IN (SELECT rowid FROM sessions WHERE expires_at <= ${at} LIMIT ${batch})`);
  return changesOf(result);
}

/** Deletes up to `batch` rows of sync_staging and of sync_seen of committed or expired sessions. */
async function purgeSyncWorkdataBatch(batch: number): Promise<number> {
  const dead = sql`sync_token IN (SELECT token FROM sync_sessions WHERE status IN ('committed', 'expired'))`;
  const results = await db.batch([
    db.delete(syncStaging).where(sql`rowid IN (SELECT rowid FROM sync_staging WHERE ${dead} LIMIT ${batch})`),
    db.delete(syncSeen).where(sql`rowid IN (SELECT rowid FROM sync_seen WHERE ${dead} LIMIT ${batch})`),
  ]);
  return results.reduce((sum: number, result) => sum + changesOf(result), 0);
}

/**
 * Deletes up to `batch` committed or expired sync sessions that ended before `cutoff` and that nothing
 * reads any more (C1-04), so `sync_sessions` stays bounded:
 * - a committed session is kept while it is the latest committed one of its (project, origin):
 *   /sync/status and the S-08 list report it;
 * - a session is kept while an observation refers to it: every observation read joins the session's
 *   status (observation history, drift baseline, chunk/commit fences), and the newest observation of
 *   a (test case, origin) is never purged;
 * - a session is kept while it still has work data (sync_seen / sync_staging foreign keys; normally
 *   purged by the step before).
 * `test_case_identities.last_seen_sync_token` is only ever compared by value, so it keeps no session.
 */
async function purgeSyncSessionBatch(cutoff: number, batch: number): Promise<number> {
  const result = await db.delete(syncSessions).where(sql`rowid IN (
    SELECT s.rowid FROM sync_sessions s
    WHERE (
        (s.status = 'committed' AND s.committed_at < ${cutoff}
          AND EXISTS (
            SELECT 1 FROM sync_sessions newer
            WHERE newer.project_id = s.project_id AND newer.status = 'committed'
              AND newer.origin = s.origin AND newer.committed_at > s.committed_at
          ))
        OR (s.status = 'expired' AND s.expires_at < ${cutoff})
      )
      AND NOT EXISTS (
        SELECT 1 FROM test_case_observations o WHERE o.project_id = s.project_id AND o.sync_token = s.token
      )
      AND NOT EXISTS (SELECT 1 FROM sync_seen WHERE sync_token = s.token)
      AND NOT EXISTS (SELECT 1 FROM sync_staging WHERE sync_token = s.token)
    LIMIT ${batch}
  )`);
  return changesOf(result);
}

const COUNTED_TABLES: ReadonlyArray<readonly [string, SQLiteTable]> = [
  ['organizations', organizations],
  ['users', users],
  ['sessions', sessions],
  ['projects', projects],
  ['test_cases', testCases],
  ['test_case_identities', testCaseIdentities],
  ['test_case_observations', testCaseObservations],
  ['test_case_history', testCaseHistory],
  ['sync_sessions', syncSessions],
  ['sync_staging', syncStaging],
  ['api_tokens', apiTokens],
];

async function tableCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [name, table] of COUNTED_TABLES) {
    const [row] = await db.select({ n: count() }).from(table);
    counts[name] = row?.n ?? 0;
  }
  return counts;
}

export interface MaintenanceOptions {
  at: number;
  /**
   * Committed observations older than this are purged (the newest per test case and origin stays);
   * observations of sessions that expired more than this long ago are purged entirely.
   */
  observationRetentionMs: number;
  limits?: MaintenanceLimits;
}

/** One maintenance run; logs and returns the summary. */
export async function runMaintenance({
  at,
  observationRetentionMs,
  limits = DEFAULT_MAINTENANCE_LIMITS,
}: MaintenanceOptions): Promise<MaintenanceSummary> {
  const cutoff = at - observationRetentionMs;
  const purge = await repeat(limits.purgeMaxIterations, async () => {
    const n = await purgeObservationBatch(cutoff, limits.purgeBatch);
    return { n, done: n < limits.purgeBatch };
  });
  const syncSessionsExpired = await sweepExpiredSyncSessions(at);
  const abandoned = await repeat(limits.abandonedMaxIterations, async () => {
    const n = await purgeAbandonedObservationBatch(cutoff, limits.abandonedBatch);
    return { n, done: n < limits.abandonedBatch };
  });
  const uiSessions = await repeat(limits.uiSessionMaxIterations, async () => {
    const n = await deleteExpiredUiSessionBatch(at, limits.uiSessionBatch);
    return { n, done: n < limits.uiSessionBatch };
  });
  const workdata = await repeat(limits.workdataMaxIterations, async () => {
    const n = await purgeSyncWorkdataBatch(limits.workdataBatch);
    return { n, done: n === 0 };
  });
  const syncSessionPurge = await repeat(limits.syncSessionMaxIterations, async () => {
    const n = await purgeSyncSessionBatch(cutoff, limits.syncSessionBatch);
    return { n, done: n < limits.syncSessionBatch };
  });
  const summary: MaintenanceSummary = {
    now: at,
    observations_purged: purge.deleted,
    observations_purge_iterations: purge.iterations,
    sync_sessions_expired: syncSessionsExpired,
    abandoned_observations_purged: abandoned.deleted,
    abandoned_observations_iterations: abandoned.iterations,
    ui_sessions_deleted: uiSessions.deleted,
    ui_session_iterations: uiSessions.iterations,
    sync_workdata_purged: workdata.deleted,
    sync_workdata_iterations: workdata.iterations,
    sync_sessions_purged: syncSessionPurge.deleted,
    sync_sessions_purge_iterations: syncSessionPurge.iterations,
    table_counts: await tableCounts(),
  };
  log('info', 'maintenance_run', { ...summary });
  return summary;
}

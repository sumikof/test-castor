// E31: sync overview of a project (spec D-01).
import { testCases } from '@schema';
import { and, db, eq, ne, sql } from 'void/db';

interface SyncOriginSummary {
  origin: string;
  lastCommittedAt: number;
  lastSummary: { created: number; changed: number; staled: number };
}

export interface SyncStatus {
  /** The latest committed session of every origin, sorted by origin. */
  origins: Array<SyncOriginSummary>;
  current: {
    /** Machine-owned drafts nobody reviewed yet. */
    unreviewed: number;
    /** Not archived, with drift. */
    drift: number;
    /** Not archived, stale. */
    stale: number;
  };
}

interface LatestSessionRow {
  origin: string;
  committed_at: number | null;
  created_count: number | null;
  changed_count: number | null;
  staled_count: number | null;
}

/**
 * The latest committed session of every origin of the project (C1-04). A recursive CTE walks the
 * distinct origins with one seek each on ix_sync_project_origin_committed (project_id, status,
 * origin, committed_at), then takes each origin's newest row with one more seek, so the rows read
 * grow with the number of origins, not with the number of sessions.
 */
async function latestCommittedSessions(projectId: string): Promise<Array<LatestSessionRow>> {
  return db.all<LatestSessionRow>(sql`
    WITH RECURSIVE origins(origin) AS (
      SELECT (SELECT MIN(origin) FROM sync_sessions WHERE project_id = ${projectId} AND status = 'committed')
      UNION ALL
      SELECT (
        SELECT MIN(origin) FROM sync_sessions
        WHERE project_id = ${projectId} AND status = 'committed' AND origin > origins.origin
      )
      FROM origins WHERE origins.origin IS NOT NULL
    )
    SELECT s.origin, s.committed_at, s.created_count, s.changed_count, s.staled_count
    FROM origins
    JOIN sync_sessions s ON s.rowid = (
      SELECT rowid FROM sync_sessions
      WHERE project_id = ${projectId} AND status = 'committed' AND origin = origins.origin
      ORDER BY committed_at DESC LIMIT 1
    )
    WHERE origins.origin IS NOT NULL`);
}

/** The three review counters in one pass over the project's test cases (C1-05). */
async function currentCounts(projectId: string): Promise<SyncStatus['current']> {
  const notArchived = ne(testCases.status, 'archived');
  const [row] = await db
    .select({
      unreviewed: sql<number>`coalesce(sum(${and(eq(testCases.status, 'draft'), eq(testCases.ownership, 'machine'))}), 0)`,
      drift: sql<number>`coalesce(sum(${and(eq(testCases.drift, 1), notArchived)}), 0)`,
      stale: sql<number>`coalesce(sum(${and(eq(testCases.isStale, 1), notArchived)}), 0)`,
    })
    .from(testCases)
    .where(eq(testCases.projectId, projectId));
  return { unreviewed: row?.unreviewed ?? 0, drift: row?.drift ?? 0, stale: row?.stale ?? 0 };
}

/**
 * The latest committed session of every origin, sorted by origin, without the review counters: what the
 * S-08 summary needs (its counters are `projectAttention`, the hub's definitions; I-34).
 */
export async function listOriginSyncs(projectId: string): Promise<Array<SyncOriginSummary>> {
  const latest = await latestCommittedSessions(projectId);
  const origins = latest.map((row) => ({
    origin: row.origin,
    lastCommittedAt: row.committed_at ?? 0,
    lastSummary: { created: row.created_count ?? 0, changed: row.changed_count ?? 0, staled: row.staled_count ?? 0 },
  }));
  return origins.sort((a, b) => a.origin.localeCompare(b.origin));
}

export async function getSyncStatus(projectId: string): Promise<SyncStatus> {
  const [origins, current] = await Promise.all([listOriginSyncs(projectId), currentCounts(projectId)]);
  return { origins, current };
}

// E31: sync overview of a project (spec D-01).
import { syncSessions, testCases } from '@schema';
import { and, count, db, desc, eq, ne } from 'void/db';

export interface SyncOriginSummary {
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

async function countTestCases(where: ReturnType<typeof and>): Promise<number> {
  const [row] = await db.select({ n: count() }).from(testCases).where(where);
  return row?.n ?? 0;
}

export async function getSyncStatus(projectId: string): Promise<SyncStatus> {
  const committed = await db
    .select()
    .from(syncSessions)
    .where(and(eq(syncSessions.projectId, projectId), eq(syncSessions.status, 'committed')))
    .orderBy(desc(syncSessions.committedAt));
  const latestByOrigin = new Map<string, SyncOriginSummary>();
  for (const row of committed) {
    if (!latestByOrigin.has(row.origin)) {
      latestByOrigin.set(row.origin, {
        origin: row.origin,
        lastCommittedAt: row.committedAt ?? 0,
        lastSummary: { created: row.createdCount ?? 0, changed: row.changedCount ?? 0, staled: row.staledCount ?? 0 },
      });
    }
  }
  const [unreviewed, drift, stale] = await Promise.all([
    countTestCases(
      and(eq(testCases.projectId, projectId), eq(testCases.status, 'draft'), eq(testCases.ownership, 'machine')),
    ),
    countTestCases(and(eq(testCases.projectId, projectId), eq(testCases.drift, 1), ne(testCases.status, 'archived'))),
    countTestCases(and(eq(testCases.projectId, projectId), eq(testCases.isStale, 1), ne(testCases.status, 'archived'))),
  ]);
  return {
    origins: [...latestByOrigin.values()].sort((a, b) => a.origin.localeCompare(b.origin)),
    current: { unreviewed, drift, stale },
  };
}

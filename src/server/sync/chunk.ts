// E29: append one chunk of observations to an open sync session (sync-protocol "chunk").
import { syncSeen, syncSessions, testCaseObservations } from '@schema';
import type { SyncSessionRow } from '@schema';
import { and, db, desc, eq, inArray, or } from 'void/db';
import type { ObservationInput } from '../../schemas/sync';
import { chunk, maxRowsPerInsert, maxRowsPerStatement } from '../db-utils';
import { loadSyncSession, touchSyncSession } from './sessions';
import type { SessionGoneReason } from './sessions';

export interface ChunkReceipt {
  externalRef: string;
  /** `inserted`: the fingerprint differs from the latest one (a change point was recorded). */
  outcome: 'inserted' | 'duplicate';
}

export type AppendChunkResult =
  | { kind: 'gone'; reason: SessionGoneReason }
  | { kind: 'ok'; received: Array<ChunkReceipt> };

/** Refs per fence SELECT: one bound parameter each plus project, origin, 'committed' and token. */
const FENCE_REFS_PER_SELECT = maxRowsPerStatement(1, 4);

/**
 * Latest fingerprint per ref among observations of committed sessions or of this session (the
 * committed-JOIN fence: another open session's observations never count).
 */
async function latestFingerprints(session: SyncSessionRow, refs: ReadonlyArray<string>): Promise<Map<string, string>> {
  const latest = new Map<string, string>();
  for (const refChunk of chunk(refs, FENCE_REFS_PER_SELECT)) {
    const rows = await db
      .select({ externalRef: testCaseObservations.externalRef, fingerprint: testCaseObservations.fingerprint })
      .from(testCaseObservations)
      .innerJoin(syncSessions, eq(syncSessions.token, testCaseObservations.syncToken))
      .where(
        and(
          eq(testCaseObservations.projectId, session.projectId),
          eq(testCaseObservations.origin, session.origin),
          inArray(testCaseObservations.externalRef, refChunk),
          or(eq(syncSessions.status, 'committed'), eq(syncSessions.token, session.token)),
        ),
      )
      .orderBy(desc(testCaseObservations.createdAt), desc(testCaseObservations.id));
    for (const row of rows) {
      if (!latest.has(row.externalRef)) {
        latest.set(row.externalRef, row.fingerprint);
      }
    }
  }
  return latest;
}

/**
 * Records an observation only where the fingerprint changed (idempotent on
 * (ref, origin, token, fingerprint)) and every ref in sync_seen, together with the sliding expiry, in
 * one batch. Gone sessions: unknown token → not_found, lapsed → expired, committed/expired → not_active.
 */
export async function appendSyncChunk(
  projectId: string,
  token: string,
  observations: ReadonlyArray<ObservationInput>,
  at: number,
): Promise<AppendChunkResult> {
  const loaded = await loadSyncSession(projectId, token, at);
  if (loaded.kind === 'gone') {
    return loaded;
  }
  if (loaded.kind !== 'active') {
    return { kind: 'gone', reason: 'not_active' };
  }
  const { session } = loaded;
  const refs = [...new Set(observations.map((o) => o.external_ref))];
  const latest = await latestFingerprints(session, refs);

  const changed = observations.filter((o) => latest.get(o.external_ref) !== o.fingerprint);
  const changedRefs = new Set(changed.map((o) => o.external_ref));
  const observationRows = changed.map((o) => ({
    id: crypto.randomUUID(),
    testCaseId: null,
    externalRef: o.external_ref,
    projectId,
    fingerprint: o.fingerprint,
    observed: JSON.stringify(o.observed),
    syncToken: token,
    origin: session.origin,
    confidence: o.confidence ?? null,
    category: o.category ?? null,
    createdAt: at,
  }));
  const seenRows = refs.map((externalRef) => ({ syncToken: token, externalRef }));

  await db.batch([
    touchSyncSession(token, at),
    ...chunk(observationRows, maxRowsPerInsert(testCaseObservations)).map((rows) =>
      db.insert(testCaseObservations).values(rows).onConflictDoNothing(),
    ),
    ...chunk(seenRows, maxRowsPerInsert(syncSeen)).map((rows) =>
      db.insert(syncSeen).values(rows).onConflictDoNothing(),
    ),
  ]);

  return {
    kind: 'ok',
    received: observations.map((o) => ({
      externalRef: o.external_ref,
      outcome: changedRefs.has(o.external_ref) ? 'inserted' : 'duplicate',
    })),
  };
}

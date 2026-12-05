// Pure parts of the sync commit pipeline (feature-inventory §3.6). The pipeline itself runs as set-based
// SQL in src/server/sync/commit.ts; these functions classify its results and state the rollup rule.

export type SyncMappingOutcome = 'created' | 'updated' | 'unchanged';

/** One external_ref the session received (sync_seen), with what the commit knows about it. */
export interface SeenRef {
  externalRef: string;
  /** Test case created for this ref by this commit (sync_staging), if any. */
  stagedTestCaseId: string | null;
  /** Test case of the (project, origin, ref) identity, if any. */
  identityTestCaseId: string | null;
  /** Whether this session recorded an observation (a change point) for the ref. */
  observed: boolean;
}

export interface SyncMapping {
  externalRef: string;
  testCaseId: string;
  outcome: SyncMappingOutcome;
}

/**
 * created: staged by this commit; updated: not staged but observed (fingerprint changed);
 * unchanged: only seen. Priority created > updated > unchanged. A ref without any test case (cannot
 * happen after a completed commit) is left out.
 */
export function classifySyncMappings(refs: Iterable<SeenRef>): Array<SyncMapping> {
  const mappings: Array<SyncMapping> = [];
  for (const ref of refs) {
    if (ref.stagedTestCaseId !== null) {
      mappings.push({ externalRef: ref.externalRef, testCaseId: ref.stagedTestCaseId, outcome: 'created' });
    } else if (ref.identityTestCaseId !== null) {
      mappings.push({
        externalRef: ref.externalRef,
        testCaseId: ref.identityTestCaseId,
        outcome: ref.observed ? 'updated' : 'unchanged',
      });
    }
  }
  return mappings;
}

/** An identity is live when it was seen within the TTL (strictly: `last_seen_at > now - ttl`). */
export function isIdentityLive(lastSeenAt: number | null, now: number, ttlMs: number): boolean {
  return lastSeenAt !== null && lastSeenAt > now - ttlMs;
}

/**
 * Rollup rule of step 7: a canonical test case is stale when it has live identities and all of them are
 * stale (`NOT EXISTS(live non-stale) AND EXISTS(live)`). Identities past the TTL are ignored, so a retired
 * origin never blocks forever. The SQL in commit.ts implements the same predicate; the DB tests check it
 * against this function.
 */
export function computeCanonicalIsStale(
  identities: ReadonlyArray<{ isStale: boolean; lastSeenAt: number | null }>,
  now: number,
  ttlMs: number,
): boolean {
  const live = identities.filter((identity) => isIdentityLive(identity.lastSeenAt, now, ttlMs));
  return live.length > 0 && live.every((identity) => identity.isStale);
}

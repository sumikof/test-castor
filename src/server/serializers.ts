// JSON shapes of the test case and sync endpoints (legacy contract, snake_case keys).
import type { SyncMapping } from '../domain/sync-commit';
import type { SyncStatus } from './sync/status';
import type { HistoryItem, Identity, Observation, Page, TestCase, TestCaseDiff } from './testcases';

/** ETag of a test case version (weak validator). */
export function etagOf(version: number): string {
  return `W/"${version}"`;
}

const IF_MATCH_RE = /^(?:W\/)?"(\d+)"$/;

/** Version of an `If-Match: "n"` / `W/"n"` header; null when missing or malformed (both 428). */
export function versionFromIfMatch(header: string | undefined): number | null {
  const match = IF_MATCH_RE.exec(header ?? '');
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** E18/E19/E21/E22: the full test case. */
export function toTestCaseJson(tc: TestCase) {
  return {
    id: tc.id,
    title: tc.title,
    target: tc.target,
    category: tc.category,
    given: tc.given,
    when: tc.when,
    then: tc.then,
    parameters: tc.parameters,
    status: tc.status,
    is_stale: tc.isStale,
    ownership: tc.ownership,
    mirror_origin: tc.mirrorOrigin,
    drift: tc.drift,
    fingerprint: tc.fingerprint,
    version: tc.version,
    confidence: tc.confidence,
    source_ref: tc.sourceRef,
    created_origin: tc.createdOrigin,
    metadata: tc.metadata,
    created_at: tc.createdAt,
    updated_at: tc.updatedAt,
  };
}

/** E17: one list item. */
export function toTestCaseListItemJson(tc: TestCase) {
  return {
    id: tc.id,
    title: tc.title,
    target: tc.target,
    category: tc.category,
    status: tc.status,
    ownership: tc.ownership,
    is_stale: tc.isStale,
    drift: tc.drift,
    version: tc.version,
    created_at: tc.createdAt,
    updated_at: tc.updatedAt,
  };
}

/** E24: the fields an accepted drift changes. */
export function toAcceptFingerprintJson(tc: TestCase) {
  return { id: tc.id, fingerprint: tc.fingerprint, drift: tc.drift, version: tc.version, updated_at: tc.updatedAt };
}

export function toHistoryJson(item: HistoryItem) {
  return {
    id: item.id,
    test_case_id: item.testCaseId,
    actor: item.actor,
    action: item.action,
    delta: item.delta,
    created_at: item.createdAt,
    actor_display: item.actorDisplay,
  };
}

export function toIdentityJson(identity: Identity) {
  return {
    id: identity.id,
    origin: identity.origin,
    external_ref: identity.externalRef,
    is_stale: identity.isStale,
    last_seen_at: identity.lastSeenAt,
    created_at: identity.createdAt,
  };
}

export function toObservationJson(observation: Observation) {
  return {
    id: observation.id,
    origin: observation.origin,
    fingerprint: observation.fingerprint,
    observed: observation.observed,
    created_at: observation.createdAt,
  };
}

/** E27: without drift (or without an observation) only `has_drift` and `canonical` are set. */
export function toDiffJson(diff: TestCaseDiff) {
  return {
    has_drift: diff.hasDrift,
    origin: diff.latest?.origin ?? null,
    observed_at: diff.latest?.observedAt ?? null,
    canonical: diff.canonical,
    latest_observation: diff.latest?.scenario ?? null,
    diff: diff.latest?.diff ?? null,
  };
}

/** `{items, total, next_cursor, has_more}` of a keyset page. */
export function toPageJson<T, J>(page: Page<T>, map: (item: T) => J) {
  return { items: page.items.map(map), total: page.total, next_cursor: page.nextCursor, has_more: page.hasMore };
}

export function toSyncMappingJson(mapping: SyncMapping) {
  return { external_ref: mapping.externalRef, test_case_id: mapping.testCaseId, outcome: mapping.outcome };
}

export function toSyncStatusJson(status: SyncStatus) {
  return {
    origins: status.origins.map((o) => ({
      origin: o.origin,
      last_committed_at: o.lastCommittedAt,
      last_summary: o.lastSummary,
    })),
    current: status.current,
  };
}

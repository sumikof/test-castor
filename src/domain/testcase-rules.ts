// Test case business rules: status state machine, PATCH change detection and the bulk action matrix
// (feature-inventory §3.1, §3.2, §1.2 E21/E23). Pure functions only.
import type { BulkAction, Category, Ownership, Status } from '../schemas/enums';
import { jsonDeepEqual } from './json';
import type { JsonObject } from './json';

/** Human-owned columns: only these are written by people, bump `version` and are protected from sync. */
export const HUMAN_FIELDS = [
  'title',
  'target',
  'category',
  'given',
  'when',
  'then',
  'parameters',
  'status',
  'confidence',
  'metadata',
] as const;
type HumanField = (typeof HUMAN_FIELDS)[number];

export interface FieldChange {
  before: unknown;
  after: unknown;
}

/** One data-driven row of `parameters`. */
export interface ParamRow {
  name?: string;
  inputs: unknown;
  expected: unknown;
}

/** Values of the human-owned columns (JSON columns decoded). */
export interface HumanFields {
  title: string;
  target: string | null;
  category: Category;
  given: string;
  when: string;
  then: string;
  parameters: Array<ParamRow> | null;
  status: Status;
  confidence: number | null;
  metadata: JsonObject | null;
}

/** PATCH input: an omitted key keeps the value, `null` clears a nullable column. */
export type HumanPatch = Partial<HumanFields>;

/**
 * Allowed status transitions: draft→approved|archived, approved→draft|archived, archived→draft.
 * A same-value "transition" is allowed (no-op); archived→approved must go through draft.
 */
export function canTransition(from: Status, to: Status): boolean {
  if (from === to) {
    return true;
  }
  switch (from) {
    case 'draft': {
      return to === 'approved' || to === 'archived';
    }
    case 'approved': {
      return to === 'draft' || to === 'archived';
    }
    case 'archived': {
      return to === 'draft';
    }
  }
}

export type HumanPatchResult =
  | {
      ok: true;
      /** Only the fields whose value really changes (JSON compared by value). */
      changes: Partial<Record<HumanField, FieldChange>>;
      /** New values of the changed fields. */
      values: HumanPatch;
      /** machine → human: the row is machine-owned and at least one field changes. */
      ownershipTransition: boolean;
      statusChange: { from: Status; to: Status } | null;
    }
  | { ok: false; error: 'invalid_transition' };

/**
 * Applies PATCH semantics to the current values. An invalid status transition rejects the whole patch.
 * A patch without real changes yields empty `changes` (the caller then writes nothing: no version bump,
 * no ownership transition, no history).
 */
export function computeHumanPatch(
  current: HumanFields & { ownership: Ownership },
  patch: HumanPatch,
): HumanPatchResult {
  if (patch.status !== undefined && !canTransition(current.status, patch.status)) {
    return { ok: false, error: 'invalid_transition' };
  }
  const changes: Partial<Record<HumanField, FieldChange>> = {};
  const values: HumanPatch = {};
  for (const field of HUMAN_FIELDS) {
    const after = patch[field];
    if (after === undefined || jsonDeepEqual(current[field], after)) {
      continue;
    }
    changes[field] = { before: current[field], after };
    Object.assign(values, { [field]: after });
  }
  const changed = Object.keys(changes).length > 0;
  return {
    ok: true,
    changes,
    values,
    ownershipTransition: changed && current.ownership === 'machine',
    statusChange:
      patch.status !== undefined && patch.status !== current.status ? { from: current.status, to: patch.status } : null,
  };
}

/** What an approval would leave open: an unresolved drift (I-28) or a stale case (I-36). */
export type ApprovalFlag = 'drift' | 'stale';

/**
 * The flags of a case an approval would keep (drift first). The single confirmation warns about them
 * and starts on the safe step; the UI's bulk approval leaves flagged drafts out unless the user
 * includes them explicitly (I-41). Same columns as the list's drift / stale signals.
 */
export function approvalFlags(tc: { drift: boolean; isStale: boolean }): Array<ApprovalFlag> {
  return [...(tc.drift ? (['drift'] as const) : []), ...(tc.isStale ? (['stale'] as const) : [])];
}

export type BulkDecision =
  | { kind: 'update'; newStatus: Status; ownershipTransition: boolean }
  | { kind: 'skip' }
  | { kind: 'error'; code: 'VALIDATION_FAILED'; message: string };

/**
 * Bulk action matrix (feature-inventory §3.2):
 * approve: draft→approved (machine→human), approved skip, archived error;
 * archive: draft|approved→archived (machine→human: approved/archived rows are always human), archived skip;
 * restore: archived→draft, others skip.
 */
export function applyBulkAction(row: { status: Status; ownership: Ownership }, action: BulkAction): BulkDecision {
  const ownershipTransition = row.ownership === 'machine';
  switch (action) {
    case 'approve': {
      if (row.status === 'draft') {
        return { kind: 'update', newStatus: 'approved', ownershipTransition };
      }
      if (row.status === 'approved') {
        return { kind: 'skip' };
      }
      return { kind: 'error', code: 'VALIDATION_FAILED', message: 'cannot approve an archived test case' };
    }
    case 'archive': {
      return row.status === 'archived'
        ? { kind: 'skip' }
        : { kind: 'update', newStatus: 'archived', ownershipTransition };
    }
    case 'restore': {
      return row.status === 'archived'
        ? { kind: 'update', newStatus: 'draft', ownershipTransition: false }
        : { kind: 'skip' };
    }
  }
}

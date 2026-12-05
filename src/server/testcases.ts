// Test case service (feature-inventory §1.2 E17–E27): reads with keyset pagination, human edits with
// optimistic concurrency, archive, bulk actions and drift acceptance. Callers pass an already resolved
// project id (guards.ts `resolveProject`) and the history actor (`historyActor`).
import {
  apiTokens,
  syncSessions,
  testCaseHistory,
  testCaseIdentities,
  testCaseObservations,
  testCases,
  users,
} from '@schema';
import type { TestCaseRow } from '@schema';
import type { SQLiteColumn, SQLiteUpdateSetSource } from 'drizzle-orm/sqlite-core';
import { and, asc, count, db, desc, eq, inArray, lt, ne, or, sql } from 'void/db';
import type { SQL } from 'void/db';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../domain/cursor';
import { structuredDiff } from '../domain/diff';
import type { Scenario } from '../domain/diff';
import { buildHistoryEntries } from '../domain/history-delta';
import type { JsonObject } from '../domain/json';
import { applyBulkAction, computeHumanPatch, HUMAN_FIELDS } from '../domain/testcase-rules';
import type { FieldChange, HumanFields, HumanPatch } from '../domain/testcase-rules';
import { CATEGORIES, HISTORY_ACTIONS, OWNERSHIPS, STATUSES } from '../schemas/enums';
import type { BulkAction, HistoryAction, Ownership, Status } from '../schemas/enums';
import type { CreateTestCaseInput, ListTestCasesQuery, PatchTestCaseInput } from '../schemas/testcases';
import { now } from './clock';
import { batchChanges, chunk, maxRowsPerStatement } from './db-utils';
import { guardedHistoryInsert, historyInsert } from './history';

// ---------------------------------------------------------------------------------------------------
// View models

/** A test case with its JSON columns decoded, flags as booleans and the derived `updatedAt`. */
export interface TestCase extends HumanFields {
  id: string;
  projectId: string;
  isStale: boolean;
  ownership: Ownership;
  mirrorOrigin: string | null;
  drift: boolean;
  fingerprint: string | null;
  version: number;
  sourceRef: JsonObject | null;
  createdOrigin: string;
  createdAt: number;
  /** `max(human_updated_at, system_updated_at, created_at)`. */
  updatedAt: number;
}

export interface HistoryItem {
  id: string;
  testCaseId: string;
  actor: string;
  action: HistoryAction;
  delta: JsonObject;
  createdAt: number;
  /** User display name, token name, or the raw actor when neither exists any more. */
  actorDisplay: string;
}

export interface Identity {
  id: string;
  origin: string;
  externalRef: string;
  isStale: boolean;
  lastSeenAt: number | null;
  createdAt: number;
}

/** The observed scenario as the satellite sent it (`title` is not exposed). */
export interface ObservedScenario extends Scenario {
  parameters: NonNullable<Scenario['parameters']>;
  source_ref: JsonObject;
  schema_version: string;
}

export interface Observation {
  id: string;
  origin: string;
  fingerprint: string;
  observed: ObservedScenario;
  createdAt: number;
}

export interface TestCaseDiff {
  hasDrift: boolean;
  canonical: Scenario;
  /** The latest committed observation of the mirror origin; null without drift or observation. */
  latest: {
    origin: string;
    observedAt: number;
    scenario: Scenario;
    diff: Partial<Record<keyof Scenario, FieldChange>>;
  } | null;
}

export interface PageRequest {
  cursor?: string | undefined;
  limit: number;
}

/** One keyset page; `total` counts every row of the scope and filters (the cursor does not apply). */
export interface Page<T> {
  items: Array<T>;
  total: number;
  nextCursor: string | null;
  hasMore: boolean;
}

// ---------------------------------------------------------------------------------------------------
// Row decoding

const storedParameters = z.array(z.object({ name: z.string().optional(), inputs: z.unknown(), expected: z.unknown() }));
const storedObject = z.record(z.string(), z.json());
const storedObserved = z.object({
  given: z.string(),
  when: z.string(),
  then: z.string(),
  parameters: storedParameters,
  source_ref: storedObject,
  schema_version: z.string(),
});
const statusSchema = z.enum(STATUSES);
const categorySchema = z.enum(CATEGORIES);
const ownershipSchema = z.enum(OWNERSHIPS);
const historyActionSchema = z.enum(HISTORY_ACTIONS);

function decodeJson<S extends z.ZodType>(schema: S, text: string): z.output<S> {
  const value: unknown = JSON.parse(text);
  return schema.parse(value);
}

function decodeNullableJson<S extends z.ZodType>(schema: S, text: string | null): z.output<S> | null {
  return text === null ? null : decodeJson(schema, text);
}

function encodeNullableJson(value: unknown): string | null {
  return value === null ? null : JSON.stringify(value);
}

export function toTestCase(row: TestCaseRow): TestCase {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    target: row.target,
    category: categorySchema.parse(row.category),
    given: row.given,
    when: row.when,
    then: row.then,
    parameters: decodeNullableJson(storedParameters, row.parameters),
    status: statusSchema.parse(row.status),
    isStale: row.isStale !== 0,
    ownership: ownershipSchema.parse(row.ownership),
    mirrorOrigin: row.mirrorOrigin,
    drift: row.drift !== 0,
    fingerprint: row.fingerprint,
    version: row.version,
    confidence: row.confidence,
    sourceRef: decodeNullableJson(storedObject, row.sourceRef),
    createdOrigin: row.createdOrigin,
    metadata: decodeNullableJson(storedObject, row.metadata),
    createdAt: row.createdAt,
    updatedAt: Math.max(row.humanUpdatedAt ?? 0, row.systemUpdatedAt ?? 0, row.createdAt),
  };
}

// ---------------------------------------------------------------------------------------------------
// Keyset pagination (newest first; ties on created_at broken by id)

/**
 * `(created_at < c) OR (created_at = c AND id < cid)` as one parenthesised term (SC-21: legacy AND-ed
 * it without parentheses, which leaked rows of other projects and filters). An unparseable cursor
 * means "from the first page" (documented legacy behavior).
 */
function keysetAfter(cursor: string | undefined, createdAt: SQLiteColumn, id: SQLiteColumn): SQL | undefined {
  const decoded = cursor === undefined ? null : decodeCursor(cursor);
  if (!decoded) {
    return undefined;
  }
  return or(lt(createdAt, decoded.createdAt), and(eq(createdAt, decoded.createdAt), lt(id, decoded.id)));
}

/** Builds a page from up to `limit + 1` rows fetched in keyset order. */
function toPage<R extends { id: string; createdAt: number }, T>(
  rows: Array<R>,
  limit: number,
  total: number,
  map: (row: R) => T,
): Page<T> {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows.at(-1);
  return {
    items: pageRows.map(map),
    total,
    nextCursor: hasMore && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null,
    hasMore,
  };
}

// ---------------------------------------------------------------------------------------------------
// Reads

async function findRow(projectId: string, id: string): Promise<TestCaseRow | undefined> {
  const [row] = await db
    .select()
    .from(testCases)
    .where(and(eq(testCases.id, id), eq(testCases.projectId, projectId)));
  return row;
}

async function exists(projectId: string, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: testCases.id })
    .from(testCases)
    .where(and(eq(testCases.id, id), eq(testCases.projectId, projectId)));
  return row !== undefined;
}

export async function getTestCase(projectId: string, id: string): Promise<TestCase | undefined> {
  const row = await findRow(projectId, id);
  return row && toTestCase(row);
}

function escapeLike(text: string): string {
  return text
    .replaceAll('\\', String.raw`\\`)
    .replaceAll('%', String.raw`\%`)
    .replaceAll('_', String.raw`\_`);
}

export type TestCaseFilters = Omit<ListTestCasesQuery, 'cursor' | 'limit'>;

/** E17: filters are AND-ed; `target` is a substring match with LIKE metacharacters escaped. */
export async function listTestCases(
  projectId: string,
  filters: TestCaseFilters,
  page: PageRequest,
): Promise<Page<TestCase>> {
  const scope = and(
    eq(testCases.projectId, projectId),
    filters.status === undefined ? undefined : eq(testCases.status, filters.status),
    filters.category === undefined ? undefined : eq(testCases.category, filters.category),
    filters.ownership === undefined ? undefined : eq(testCases.ownership, filters.ownership),
    filters.drift === undefined ? undefined : eq(testCases.drift, filters.drift ? 1 : 0),
    filters.is_stale === undefined ? undefined : eq(testCases.isStale, filters.is_stale ? 1 : 0),
    filters.target === undefined
      ? undefined
      : sql`${testCases.target} LIKE ${`%${escapeLike(filters.target)}%`} ESCAPE '\\'`,
  );
  const [totalRow] = await db.select({ n: count() }).from(testCases).where(scope);
  const rows = await db
    .select()
    .from(testCases)
    .where(and(scope, keysetAfter(page.cursor, testCases.createdAt, testCases.id)))
    .orderBy(desc(testCases.createdAt), desc(testCases.id))
    .limit(page.limit + 1);
  return toPage(rows, page.limit, totalRow?.n ?? 0, toTestCase);
}

/** E20: history of a test case, newest first. Undefined when the test case is not in the project. */
export async function listHistory(
  projectId: string,
  testCaseId: string,
  page: PageRequest,
): Promise<Page<HistoryItem> | undefined> {
  if (!(await exists(projectId, testCaseId))) {
    return undefined;
  }
  const scope = eq(testCaseHistory.testCaseId, testCaseId);
  const [totalRow] = await db.select({ n: count() }).from(testCaseHistory).where(scope);
  const rows = await db
    .select({
      id: testCaseHistory.id,
      testCaseId: testCaseHistory.testCaseId,
      actor: testCaseHistory.actor,
      action: testCaseHistory.action,
      delta: testCaseHistory.delta,
      createdAt: testCaseHistory.createdAt,
      actorDisplay: sql<string>`COALESCE(${users.displayName}, ${apiTokens.name}, ${testCaseHistory.actor})`,
    })
    .from(testCaseHistory)
    .leftJoin(users, sql`${testCaseHistory.actor} = 'user:' || ${users.id}`)
    .leftJoin(apiTokens, sql`${testCaseHistory.actor} = 'token:' || ${apiTokens.id}`)
    .where(and(scope, keysetAfter(page.cursor, testCaseHistory.createdAt, testCaseHistory.id)))
    .orderBy(desc(testCaseHistory.createdAt), desc(testCaseHistory.id))
    .limit(page.limit + 1);
  return toPage(rows, page.limit, totalRow?.n ?? 0, (row) => ({
    ...row,
    action: historyActionSchema.parse(row.action),
    delta: decodeJson(storedObject, row.delta),
  }));
}

/** E25: identities of a test case, oldest first. Undefined when the test case is not in the project. */
export async function listIdentities(projectId: string, testCaseId: string): Promise<Array<Identity> | undefined> {
  if (!(await exists(projectId, testCaseId))) {
    return undefined;
  }
  const rows = await db
    .select()
    .from(testCaseIdentities)
    .where(and(eq(testCaseIdentities.testCaseId, testCaseId), eq(testCaseIdentities.projectId, projectId)))
    .orderBy(asc(testCaseIdentities.createdAt), asc(testCaseIdentities.id));
  return rows.map((row) => ({
    id: row.id,
    origin: row.origin,
    externalRef: row.externalRef,
    isStale: row.isStale !== 0,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
  }));
}

function toObservation(row: typeof testCaseObservations.$inferSelect): Observation {
  return {
    id: row.id,
    origin: row.origin,
    fingerprint: row.fingerprint,
    observed: decodeJson(storedObserved, row.observed),
    createdAt: row.createdAt,
  };
}

/**
 * E26: observations of committed sync sessions only (an open session's data is invisible), newest
 * first, optionally of one origin. Undefined when the test case is not in the project.
 */
export async function listObservations(
  projectId: string,
  testCaseId: string,
  query: PageRequest & { origin?: string | undefined },
): Promise<Page<Observation> | undefined> {
  if (!(await exists(projectId, testCaseId))) {
    return undefined;
  }
  const scope = and(
    eq(testCaseObservations.testCaseId, testCaseId),
    eq(testCaseObservations.projectId, projectId),
    eq(syncSessions.status, 'committed'),
    query.origin === undefined ? undefined : eq(testCaseObservations.origin, query.origin),
  );
  const [totalRow] = await db
    .select({ n: count() })
    .from(testCaseObservations)
    .innerJoin(syncSessions, eq(syncSessions.token, testCaseObservations.syncToken))
    .where(scope);
  const rows = await db
    .select({ observation: testCaseObservations })
    .from(testCaseObservations)
    .innerJoin(syncSessions, eq(syncSessions.token, testCaseObservations.syncToken))
    .where(and(scope, keysetAfter(query.cursor, testCaseObservations.createdAt, testCaseObservations.id)))
    .orderBy(desc(testCaseObservations.createdAt), desc(testCaseObservations.id))
    .limit(query.limit + 1);
  return toPage(
    rows.map((r) => r.observation),
    query.limit,
    totalRow?.n ?? 0,
    toObservation,
  );
}

/** The latest observation of the test case's mirror origin from a committed session (drift baseline). */
async function latestCommittedObservation(projectId: string, testCaseId: string): Promise<Observation | undefined> {
  const [row] = await db
    .select({ observation: testCaseObservations })
    .from(testCaseObservations)
    .innerJoin(testCases, eq(testCases.id, testCaseObservations.testCaseId))
    .innerJoin(syncSessions, eq(syncSessions.token, testCaseObservations.syncToken))
    .where(
      and(
        eq(testCaseObservations.testCaseId, testCaseId),
        eq(testCaseObservations.projectId, projectId),
        eq(syncSessions.status, 'committed'),
        eq(testCaseObservations.origin, testCases.mirrorOrigin),
      ),
    )
    .orderBy(desc(testCaseObservations.createdAt), desc(testCaseObservations.id))
    .limit(1);
  return row && toObservation(row.observation);
}

/** E27: canonical scenario vs the latest committed observation (only when the test case has drift). */
export async function getTestCaseDiff(projectId: string, id: string): Promise<TestCaseDiff | undefined> {
  const testCase = await getTestCase(projectId, id);
  if (!testCase) {
    return undefined;
  }
  const canonical: Scenario = {
    given: testCase.given,
    when: testCase.when,
    then: testCase.then,
    parameters: testCase.parameters,
  };
  const observation = testCase.drift ? await latestCommittedObservation(projectId, id) : undefined;
  if (!observation) {
    return { hasDrift: testCase.drift, canonical, latest: null };
  }
  const scenario: Scenario = {
    given: observation.observed.given,
    when: observation.observed.when,
    then: observation.observed.then,
    parameters: observation.observed.parameters,
  };
  return {
    hasDrift: true,
    canonical,
    latest: {
      origin: observation.origin,
      observedAt: observation.createdAt,
      scenario,
      diff: structuredDiff(canonical, scenario),
    },
  };
}

// ---------------------------------------------------------------------------------------------------
// Writes

/** `ownership` after a human write: machine-owned rows become human-owned (SQL side, current row). */
const OWNERSHIP_TO_HUMAN = sql`CASE WHEN ${testCases.ownership} = 'machine' THEN 'human' ELSE ${testCases.ownership} END`;

function bumpedVersion(): SQL {
  return sql`${testCases.version} + 1`;
}

/** E18: a manual test case (human-owned, created_origin `manual`, version 1) and its `created` entry. */
export async function createTestCase(projectId: string, actor: string, input: CreateTestCaseInput): Promise<TestCase> {
  const createdAt = now();
  const row: TestCaseRow = {
    id: crypto.randomUUID(),
    projectId,
    title: input.title,
    target: input.target ?? null,
    category: input.category,
    given: input.given,
    when: input.when,
    then: input.then,
    parameters: encodeNullableJson(input.parameters ?? null),
    status: input.status,
    isStale: 0,
    ownership: 'human',
    mirrorOrigin: null,
    drift: 0,
    fingerprint: null,
    version: 1,
    confidence: input.confidence ?? null,
    sourceRef: encodeNullableJson(input.source_ref ?? null),
    createdOrigin: 'manual',
    metadata: encodeNullableJson(input.metadata ?? null),
    humanUpdatedAt: createdAt,
    systemUpdatedAt: null,
    createdAt,
  };
  await batchChanges([
    db.insert(testCases).values(row),
    historyInsert({ testCaseId: row.id, actor, action: 'created', delta: {} }, createdAt),
  ]);
  return toTestCase(row);
}

/** The human-owned part of a PATCH body (`source_ref` is not human-owned and is ignored). */
export function humanPatchOf(input: PatchTestCaseInput): HumanPatch {
  const patch: HumanPatch = {};
  for (const field of HUMAN_FIELDS) {
    if (input[field] !== undefined) {
      Object.assign(patch, { [field]: input[field] });
    }
  }
  return patch;
}

function humanColumns(values: HumanPatch): SQLiteUpdateSetSource<typeof testCases> {
  const { parameters, metadata, ...plain } = values;
  return {
    ...plain,
    ...(parameters !== undefined && { parameters: encodeNullableJson(parameters) }),
    ...(metadata !== undefined && { metadata: encodeNullableJson(metadata) }),
  };
}

export type UpdateTestCaseResult =
  | { kind: 'ok'; testCase: TestCase }
  | { kind: 'not_found' }
  | { kind: 'invalid_transition' }
  | { kind: 'conflict' };

/**
 * E21: human edit with optimistic concurrency. Order of checks: not found → invalid status transition
 * → no-op (nothing changes, no version check, current value returned) → version mismatch. The version
 * check is the UPDATE's `WHERE version = expected` itself, so two writers that read the same version
 * cannot both win; history rows are only written when that UPDATE changed the row.
 */
export async function updateTestCase(
  projectId: string,
  id: string,
  actor: string,
  expectedVersion: number,
  patch: HumanPatch,
): Promise<UpdateTestCaseResult> {
  const current = await getTestCase(projectId, id);
  if (!current) {
    return { kind: 'not_found' };
  }
  const result = computeHumanPatch(current, patch);
  if (!result.ok) {
    return { kind: 'invalid_transition' };
  }
  if (Object.keys(result.changes).length === 0) {
    return { kind: 'ok', testCase: current };
  }
  const at = now();
  const entries = buildHistoryEntries(result.changes, result.statusChange);
  const [updated = 0] = await batchChanges([
    db
      .update(testCases)
      .set({
        ...humanColumns(result.values),
        humanUpdatedAt: at,
        version: bumpedVersion(),
        ...(result.ownershipTransition && { ownership: OWNERSHIP_TO_HUMAN }),
      })
      .where(and(eq(testCases.id, id), eq(testCases.projectId, projectId), eq(testCases.version, expectedVersion))),
    ...entries.map((entry) => guardedHistoryInsert({ testCaseId: id, actor, ...entry }, at)),
  ]);
  if (updated === 0) {
    return { kind: 'conflict' };
  }
  const testCase = await getTestCase(projectId, id);
  return testCase ? { kind: 'ok', testCase } : { kind: 'not_found' };
}

/**
 * E22 (DELETE): archive without a version check; idempotent (an archived row is returned as is and a
 * concurrent archive writes one history entry only). Undefined when the test case is not in the project.
 */
export async function archiveTestCase(projectId: string, id: string, actor: string): Promise<TestCase | undefined> {
  const current = await getTestCase(projectId, id);
  if (!current || current.status === 'archived') {
    return current;
  }
  const at = now();
  await batchChanges([
    db
      .update(testCases)
      .set({ status: 'archived', version: bumpedVersion(), ownership: OWNERSHIP_TO_HUMAN, humanUpdatedAt: at })
      .where(and(eq(testCases.id, id), eq(testCases.projectId, projectId), ne(testCases.status, 'archived'))),
    guardedHistoryInsert(
      {
        testCaseId: id,
        actor,
        action: 'status_changed',
        delta: { status: { before: current.status, after: 'archived' } },
      },
      at,
    ),
  ]);
  return getTestCase(projectId, id);
}

export interface BulkResult {
  updated: number;
  skipped: number;
  errors: Array<{ id: string; code: 'NOT_FOUND' | 'VALIDATION_FAILED'; message: string }>;
}

/** Ids per SELECT of a bulk action: one bound parameter each plus `project_id`. */
const BULK_IDS_PER_SELECT = maxRowsPerStatement(1, 1);

/**
 * E23: approve / archive / restore per the bulk matrix. Duplicate ids count once. Each row is written
 * with `WHERE status = <read> AND version = <read>` and its history entry only when that UPDATE
 * changed the row (B-09): a row changed by someone else between the read and the write is not
 * overwritten and counts as skipped. All writes run in one batch (atomic).
 */
export async function bulkAction(
  projectId: string,
  ids: ReadonlyArray<string>,
  action: BulkAction,
  actor: string,
): Promise<BulkResult> {
  const uniqueIds = [...new Set(ids)];
  const rowsById = new Map<string, { status: string; ownership: string; version: number }>();
  for (const idChunk of chunk(uniqueIds, BULK_IDS_PER_SELECT)) {
    const rows = await db
      .select({
        id: testCases.id,
        status: testCases.status,
        ownership: testCases.ownership,
        version: testCases.version,
      })
      .from(testCases)
      .where(and(eq(testCases.projectId, projectId), inArray(testCases.id, idChunk)));
    for (const row of rows) {
      rowsById.set(row.id, row);
    }
  }

  const at = now();
  const result: BulkResult = { updated: 0, skipped: 0, errors: [] };
  const writes: Array<ReturnType<typeof bulkWrite>> = [];
  for (const id of uniqueIds) {
    const row = rowsById.get(id);
    if (!row) {
      result.errors.push({ id, code: 'NOT_FOUND', message: 'test case not found' });
      continue;
    }
    const status = statusSchema.parse(row.status);
    const decision = applyBulkAction({ status, ownership: ownershipSchema.parse(row.ownership) }, action);
    if (decision.kind === 'skip') {
      result.skipped++;
    } else if (decision.kind === 'error') {
      result.errors.push({ id, code: decision.code, message: decision.message });
    } else {
      writes.push(bulkWrite(projectId, actor, { id, status, version: row.version }, decision, at));
    }
  }
  const [first, ...rest] = writes.flat();
  if (first) {
    const changes = await batchChanges([first, ...rest]);
    // Statement 2k is the UPDATE of the k-th write, 2k+1 its guarded history insert.
    for (let i = 0; i < changes.length; i += 2) {
      if (changes[i] === 0) {
        result.skipped++;
      } else {
        result.updated++;
      }
    }
  }
  return result;
}

/** The guarded UPDATE of one bulk row and its `status_changed` entry. */
function bulkWrite(
  projectId: string,
  actor: string,
  read: { id: string; status: Status; version: number },
  next: { newStatus: Status; ownershipTransition: boolean },
  at: number,
) {
  return [
    db
      .update(testCases)
      .set({
        status: next.newStatus,
        version: bumpedVersion(),
        humanUpdatedAt: at,
        ...(next.ownershipTransition && { ownership: OWNERSHIP_TO_HUMAN }),
      })
      .where(
        and(
          eq(testCases.id, read.id),
          eq(testCases.projectId, projectId),
          eq(testCases.status, read.status),
          eq(testCases.version, read.version),
        ),
      ),
    guardedHistoryInsert(
      {
        testCaseId: read.id,
        actor,
        action: 'status_changed',
        delta: { status: { before: read.status, after: next.newStatus } },
      },
      at,
    ),
  ] as const;
}

export type AcceptFingerprintResult =
  | { kind: 'ok'; testCase: TestCase }
  | { kind: 'not_found' }
  | { kind: 'no_drift' }
  | { kind: 'conflict' };

/**
 * E24: accept the drift of a human-owned test case: the fingerprint becomes the latest committed
 * observation's (of the mirror origin; unchanged without one), drift is cleared, version bumped.
 * Checks: not found → no drift (before the version check) → version mismatch (the UPDATE's WHERE).
 * History: `status_changed` with `{drift, fingerprint}` (documented legacy behavior, SC-23).
 */
export async function acceptFingerprint(
  projectId: string,
  id: string,
  actor: string,
  expectedVersion: number,
): Promise<AcceptFingerprintResult> {
  const current = await getTestCase(projectId, id);
  if (!current) {
    return { kind: 'not_found' };
  }
  if (!current.drift) {
    return { kind: 'no_drift' };
  }
  const latest = await latestCommittedObservation(projectId, id);
  const fingerprint = latest ? latest.fingerprint : current.fingerprint;
  const at = now();
  const [updated = 0] = await batchChanges([
    db
      .update(testCases)
      .set({ fingerprint, drift: 0, version: bumpedVersion(), humanUpdatedAt: at })
      .where(and(eq(testCases.id, id), eq(testCases.projectId, projectId), eq(testCases.version, expectedVersion))),
    guardedHistoryInsert(
      {
        testCaseId: id,
        actor,
        action: 'status_changed',
        delta: {
          drift: { before: true, after: false },
          fingerprint: { before: current.fingerprint, after: fingerprint },
        },
      },
      at,
    ),
  ]);
  if (updated === 0) {
    return { kind: 'conflict' };
  }
  const testCase = await getTestCase(projectId, id);
  return testCase ? { kind: 'ok', testCase } : { kind: 'not_found' };
}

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
import { and, asc, count, db, desc, eq, gt, inArray, lt, ne, or, sql } from 'void/db';
import type { SQL } from 'void/db';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../domain/cursor';
import { structuredDiff } from '../domain/diff';
import type { Scenario } from '../domain/diff';
import { buildHistoryEntries } from '../domain/history-delta';
import type { HistoryEntry } from '../domain/history-delta';
import type { JsonObject } from '../domain/json';
import { applyBulkAction, approvalFlags, computeHumanPatch, HUMAN_FIELDS } from '../domain/testcase-rules';
import type { FieldChange, HumanFields, HumanPatch, HumanPatchResult } from '../domain/testcase-rules';
import { CATEGORIES, HISTORY_ACTIONS, OWNERSHIPS, STATUSES } from '../schemas/enums';
import type { BulkAction, HistoryAction, Ownership, Status } from '../schemas/enums';
import type { CreateTestCaseInput, ListTestCasesQuery, PatchTestCaseInput } from '../schemas/testcases';
import { now } from './clock';
import { getConfig } from './config';
import { batchChanges, chunk, maxRowsPerStatement } from './db-utils';
import { guardedHistoryInsert, historyInsert } from './history';
import { rollupIsStale } from './sync/commit';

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
interface ObservedScenario extends Scenario {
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
    /** The observation's id: the one a page reviewed, pinned in its form (I-27). */
    id: string;
    origin: string;
    observedAt: number;
    /** The observation's fingerprint (what accepting the drift adopts). */
    fingerprint: string;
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

/** Also used by the sorted list views (testcase-sort.ts, I-45). */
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

type TestCaseFilters = Omit<ListTestCasesQuery, 'cursor' | 'limit'>;

/**
 * Filters of the UI list: the API filters plus page-only ones the REST API never passes (its zod query
 * strips unknown keys). `q` is a substring match on the title or the target, or a prefix of the id;
 * `archived: false` leaves archived rows out (the drift / stale attention links, whose counts exclude
 * the archive); `unobserved: true` selects approved cases no agent observes any more (I-30).
 */
export interface PageTestCaseFilters extends TestCaseFilters {
  q?: string | undefined;
  archived?: false | undefined;
  unobserved?: true | undefined;
}

const likeContains = (column: SQLiteColumn, text: string): SQL =>
  sql`${column} LIKE ${`%${escapeLike(text)}%`} ESCAPE '\\'`;

const likePrefix = (column: SQLiteColumn, text: string): SQL =>
  sql`${column} LIKE ${`${escapeLike(text)}%`} ESCAPE '\\'`;

/**
 * Approved test cases that are no longer observed: the sync rollup's own condition (every live identity
 * stale, at least one live; `rollupIsStale`), which the rollup never writes for approved cases (their
 * `is_stale` is protected, docs/data-model.md). Rows already marked stale are left to the stale filter,
 * so 観測なし and stale never count the same case. Uses the identity TTL of the sync commit.
 */
export function unobservedApproved(at: number): SQL | undefined {
  return and(eq(testCases.status, 'approved'), eq(testCases.isStale, 0), rollupIsStale(at, getConfig().identityTtlMs));
}

/** The project and every filter, AND-ed (shared by the list, its sorted views and the review queue). */
export function listScope(projectId: string, filters: PageTestCaseFilters): SQL | undefined {
  return and(
    eq(testCases.projectId, projectId),
    filters.status === undefined ? undefined : eq(testCases.status, filters.status),
    filters.archived === false ? ne(testCases.status, 'archived') : undefined,
    filters.category === undefined ? undefined : eq(testCases.category, filters.category),
    filters.ownership === undefined ? undefined : eq(testCases.ownership, filters.ownership),
    filters.drift === undefined ? undefined : eq(testCases.drift, filters.drift ? 1 : 0),
    filters.is_stale === undefined ? undefined : eq(testCases.isStale, filters.is_stale ? 1 : 0),
    filters.target === undefined ? undefined : likeContains(testCases.target, filters.target),
    filters.unobserved ? unobservedApproved(now()) : undefined,
    filters.q === undefined
      ? undefined
      : or(
          likeContains(testCases.title, filters.q),
          likeContains(testCases.target, filters.q),
          likePrefix(testCases.id, filters.q),
        ),
  );
}

/** What a list row shows beyond the test case itself (page-only; the REST list does not read it). */
export interface ListRowSignals {
  /** Newest `last_seen_at` of the case's identities (null: never observed, e.g. created by hand). */
  lastSeenAt: number | null;
  confidence: number | null;
  /** Approved and no longer observed (`unobserved=true`). */
  unobserved: boolean;
  /** Drift rows: the fields the latest committed observation changes (empty when it cannot be read). */
  driftFields: Array<keyof Scenario>;
}

/** Ids per statement of `listRowSignals` (G-01: the project id and two TTL cutoffs are bound too). */
const SIGNAL_IDS_PER_STATEMENT = 90;

/**
 * The observation signals of one list page (I-30/I-31): last observed time, confidence, 観測なし and,
 * for drift rows, which fields changed. Two reads per chunk of ids (pages are ≤ 100 rows): one over
 * the rows with correlated identity lookups (ix_identity_rollup), one for the latest committed
 * observation of each drift row's mirror origin (committed-session fence, G-04).
 */
export async function listRowSignals(
  projectId: string,
  rows: ReadonlyArray<TestCase>,
): Promise<Map<string, ListRowSignals>> {
  const at = now();
  const unobserved = unobservedApproved(at) ?? sql`0`;
  const drifted = rows.filter((r) => r.drift);
  const [base, latest] = await Promise.all([
    Promise.all(
      chunk(
        rows.map((r) => r.id),
        SIGNAL_IDS_PER_STATEMENT,
      ).map((ids) =>
        db
          .select({
            id: testCases.id,
            confidence: testCases.confidence,
            lastSeenAt: sql<number | null>`(
              SELECT max(i.last_seen_at) FROM test_case_identities i WHERE i.test_case_id = test_cases.id
            )`,
            unobserved: sql<number>`(CASE WHEN ${unobserved} THEN 1 ELSE 0 END)`,
          })
          .from(testCases)
          .where(and(eq(testCases.projectId, projectId), inArray(testCases.id, ids))),
      ),
    ),
    Promise.all(
      chunk(
        drifted.map((r) => r.id),
        SIGNAL_IDS_PER_STATEMENT,
      ).map((ids) =>
        db.all<{ test_case_id: string; observed: string }>(sql`
          SELECT test_case_id, observed FROM (
            SELECT o.test_case_id, o.observed,
              ROW_NUMBER() OVER (PARTITION BY o.test_case_id ORDER BY o.created_at DESC, o.id DESC) AS rn
            FROM test_case_observations o
            JOIN test_cases t ON t.id = o.test_case_id
            JOIN sync_sessions s ON s.token = o.sync_token
            WHERE o.project_id = ${projectId} AND s.status = 'committed' AND o.origin = t.mirror_origin
              AND o.test_case_id IN (${sql.join(
                ids.map((id) => sql`${id}`),
                sql`, `,
              )})
          ) WHERE rn = 1`),
      ),
    ),
  ]);
  const observedOf = new Map(latest.flat().map((r) => [r.test_case_id, r.observed] as const));
  const fieldsOf = (tc: TestCase): Array<keyof Scenario> => {
    const text = observedOf.get(tc.id);
    if (!tc.drift || text === undefined) {
      return [];
    }
    const parsed = storedObserved.safeParse(JSON.parse(text));
    if (!parsed.success) {
      return [];
    }
    const canonical: Scenario = { given: tc.given, when: tc.when, then: tc.then, parameters: tc.parameters };
    const o = parsed.data;
    const diff = structuredDiff(canonical, { given: o.given, when: o.when, then: o.then, parameters: o.parameters });
    return (['given', 'when', 'then', 'parameters'] as const).filter((field) => diff[field] !== undefined);
  };
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  const signals = new Map<string, ListRowSignals>();
  for (const row of base.flat()) {
    const tc = byId.get(row.id);
    if (tc) {
      signals.set(row.id, {
        lastSeenAt: row.lastSeenAt,
        confidence: row.confidence,
        unobserved: row.unobserved === 1,
        driftFields: fieldsOf(tc),
      });
    }
  }
  return signals;
}

/**
 * E17: filters are AND-ed; `target` (and the page-only `q`) are substring matches with LIKE
 * metacharacters escaped.
 */
export async function listTestCases(
  projectId: string,
  filters: PageTestCaseFilters,
  page: PageRequest,
): Promise<Page<TestCase>> {
  const scope = listScope(projectId, filters);
  const [totalRow] = await db.select({ n: count() }).from(testCases).where(scope);
  const rows = await db
    .select()
    .from(testCases)
    .where(and(scope, keysetAfter(page.cursor, testCases.createdAt, testCases.id)))
    .orderBy(desc(testCases.createdAt), desc(testCases.id))
    .limit(page.limit + 1);
  return toPage(rows, page.limit, totalRow?.n ?? 0, toTestCase);
}

/** Rows of the list with these filters (the count a link to that list shows, e.g. the create guide's overlap note). */
export async function countTestCases(projectId: string, filters: PageTestCaseFilters): Promise<number> {
  const [row] = await db.select({ n: count() }).from(testCases).where(listScope(projectId, filters));
  return row?.n ?? 0;
}

/** Ids per statement of `bulkApprovalPreview` (G-01: the project id and the draft status are bound too). */
const APPROVAL_IDS_PER_SELECT = maxRowsPerStatement(1, 2);

/** The machine-owned drafts an approval hands to people, and the agents whose updates stop. */
interface MachineHandover {
  count: number;
  /** `mirror_origin` of those drafts, sorted (unknown origins left out). */
  origins: Array<string>;
}

/** What the UI's bulk approval of `ids` would do (S-15, I-41). Only drafts transition (approved rows are skipped). */
export interface BulkApprovalPreview {
  /** Selected drafts with an open drift / that are stale (a draft can be both). */
  drift: number;
  stale: number;
  /** Selected drafts with either flag: left out of the approval unless included explicitly. */
  flagged: number;
  /** Machine-owned drafts that become human: by default (flagged left out) and with the flagged included. */
  machine: MachineHandover;
  machineWithFlagged: MachineHandover;
}

const handover = (rows: ReadonlyArray<{ ownership: string; origin: string | null }>): MachineHandover => {
  const machine = rows.filter((r) => r.ownership === 'machine');
  const origins = new Set(machine.flatMap((r) => (r.origin === null ? [] : [r.origin])));
  return { count: machine.length, origins: [...origins].sort() };
};

/**
 * The bulk confirmation's numbers for an approval (S-15): the selected drafts that are stale or have
 * an open drift (`approvalFlags`, the single confirmation's rule), and the machine-owned drafts an
 * approval hands to people, counting only rows that actually transition (draft → approved; c4-tech #6).
 * Unknown ids and other projects' ids are skipped.
 */
export async function bulkApprovalPreview(projectId: string, ids: ReadonlyArray<string>): Promise<BulkApprovalPreview> {
  const drafts: Array<{ ownership: string; origin: string | null; flagged: boolean; drift: boolean; stale: boolean }> =
    [];
  for (const idChunk of chunk([...new Set(ids)], APPROVAL_IDS_PER_SELECT)) {
    const rows = await db
      .select({
        ownership: testCases.ownership,
        origin: testCases.mirrorOrigin,
        drift: testCases.drift,
        isStale: testCases.isStale,
      })
      .from(testCases)
      .where(and(eq(testCases.projectId, projectId), eq(testCases.status, 'draft'), inArray(testCases.id, idChunk)));
    for (const row of rows) {
      const flags = approvalFlags({ drift: row.drift === 1, isStale: row.isStale === 1 });
      drafts.push({
        ownership: row.ownership,
        origin: row.origin,
        flagged: flags.length > 0,
        drift: flags.includes('drift'),
        stale: flags.includes('stale'),
      });
    }
  }
  return {
    drift: drafts.filter((d) => d.drift).length,
    stale: drafts.filter((d) => d.stale).length,
    flagged: drafts.filter((d) => d.flagged).length,
    machine: handover(drafts.filter((d) => !d.flagged)),
    machineWithFlagged: handover(drafts),
  };
}

/** Where a test case sits in the filtered list (the UI review queue). */
export interface QueuePosition {
  /** 1-based position in the list order; null when the case itself does not match the filters (any more). */
  index: number | null;
  /** Rows matching the filters. */
  total: number;
  /**
   * Rows matching the filters from the case on in list order (itself when it matches, and every row
   * after it): what is left of the queue. Unlike `index` it stays truthful when processed cases drop
   * out of the filter (an approved case leaves a draft queue, so the next one is always 「1 / N」).
   */
  remaining: number;
  /** The neighbours in list order (newest first), whether or not the case itself matches. */
  prevId: string | null;
  nextId: string | null;
}

/** Rows after `anchor` in the list's order (created_at desc, id desc). */
function olderThan(anchor: { id: string; createdAt: number }): SQL | undefined {
  return or(
    lt(testCases.createdAt, anchor.createdAt),
    and(eq(testCases.createdAt, anchor.createdAt), lt(testCases.id, anchor.id)),
  );
}

/**
 * The case after `anchor` among the rows `filters` select (list order), or null: one keyset read. What
 * a queue step needs (the confirmations and their actions), without `queuePosition`'s counts (I-34).
 */
export async function nextInList(
  projectId: string,
  filters: PageTestCaseFilters,
  anchor: { id: string; createdAt: number },
): Promise<string | null> {
  const [row] = await db
    .select({ id: testCases.id })
    .from(testCases)
    .where(and(listScope(projectId, filters), olderThan(anchor)))
    .orderBy(desc(testCases.createdAt), desc(testCases.id))
    .limit(1);
  return row?.id ?? null;
}

/**
 * The review-queue position of `anchor` within the rows `filters` select, in the list's own order
 * (created_at desc, id desc). Five reads in one batch (one round trip): the counts cost what the list's
 * own total does, the neighbours are one-row keyset lookups. A case that no longer matches (e.g. just
 * approved out of a draft queue) still gets its neighbours, so the queue can go on.
 */
export async function queuePosition(
  projectId: string,
  filters: PageTestCaseFilters,
  anchor: { id: string; createdAt: number },
): Promise<QueuePosition> {
  const scope = listScope(projectId, filters);
  const newer = or(
    gt(testCases.createdAt, anchor.createdAt),
    and(eq(testCases.createdAt, anchor.createdAt), gt(testCases.id, anchor.id)),
  );
  const older = olderThan(anchor);
  const [totalRows, newerRows, selfRows, prevRows, nextRows] = await db.batch([
    db.select({ n: count() }).from(testCases).where(scope),
    db.select({ n: count() }).from(testCases).where(and(scope, newer)),
    db
      .select({ n: count() })
      .from(testCases)
      .where(and(scope, eq(testCases.id, anchor.id))),
    db
      .select({ id: testCases.id })
      .from(testCases)
      .where(and(scope, newer))
      .orderBy(asc(testCases.createdAt), asc(testCases.id))
      .limit(1),
    db
      .select({ id: testCases.id })
      .from(testCases)
      .where(and(scope, older))
      .orderBy(desc(testCases.createdAt), desc(testCases.id))
      .limit(1),
  ]);
  const matches = (selfRows[0]?.n ?? 0) > 0;
  const total = totalRows[0]?.n ?? 0;
  const newerCount = newerRows[0]?.n ?? 0;
  return {
    index: matches ? newerCount + 1 : null,
    total,
    remaining: total - newerCount,
    prevId: prevRows[0]?.id ?? null,
    nextId: nextRows[0]?.id ?? null,
  };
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
      id: observation.id,
      origin: observation.origin,
      observedAt: observation.createdAt,
      fingerprint: observation.fingerprint,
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

type HumanEdit = Extract<HumanPatchResult, { ok: true }>;

/** Columns a human edit writes (E21): the changed fields, `human_updated_at`, machine → human. No version. */
function humanEditColumns(edit: HumanEdit, at: number): SQLiteUpdateSetSource<typeof testCases> {
  return {
    ...humanColumns(edit.values),
    humanUpdatedAt: at,
    ...(edit.ownershipTransition && { ownership: OWNERSHIP_TO_HUMAN }),
  };
}

/** The `status_changed` entry of a drift acceptance: `{drift, fingerprint}` (documented legacy behavior, SC-23). */
function acceptanceEntry(fingerprintBefore: string | null, fingerprintAfter: string | null): HistoryEntry {
  return {
    action: 'status_changed',
    delta: {
      drift: { before: true, after: false },
      fingerprint: { before: fingerprintBefore, after: fingerprintAfter },
    },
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
      .set({ ...humanEditColumns(result, at), version: bumpedVersion() })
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
  // The E23 response shape: no `excluded` (nothing is excluded here).
  const { updated, skipped, errors } = await runBulkAction(projectId, ids, action, actor, false);
  return { updated, skipped, errors };
}

/** The UI's bulk result: also the flagged drafts left out of an approval (I-41). */
export interface PageBulkResult extends BulkResult {
  excluded: number;
}

/**
 * S-15: `bulkAction` with the UI's approval safety (I-41). Unless `includeFlagged`, an approval leaves
 * out the drafts that are stale or have an open drift (`approvalFlags`), decided here from the rows
 * read at execution time, never from the form; a draft that becomes flagged between that read and the
 * write is not approved either (the UPDATE is guarded by `drift = 0 AND is_stale = 0`) and counts as
 * skipped. Other actions are unchanged. The REST API (E23) keeps `bulkAction`, without the exclusion.
 */
export function bulkActionFromPage(
  projectId: string,
  ids: ReadonlyArray<string>,
  action: BulkAction,
  actor: string,
  options: { includeFlagged: boolean },
): Promise<PageBulkResult> {
  return runBulkAction(projectId, ids, action, actor, action === 'approve' && !options.includeFlagged);
}

async function runBulkAction(
  projectId: string,
  ids: ReadonlyArray<string>,
  action: BulkAction,
  actor: string,
  excludeFlagged: boolean,
): Promise<PageBulkResult> {
  const uniqueIds = [...new Set(ids)];
  const rowsById = new Map<
    string,
    { status: string; ownership: string; version: number; drift: number; isStale: number }
  >();
  for (const idChunk of chunk(uniqueIds, BULK_IDS_PER_SELECT)) {
    const rows = await db
      .select({
        id: testCases.id,
        status: testCases.status,
        ownership: testCases.ownership,
        version: testCases.version,
        drift: testCases.drift,
        isStale: testCases.isStale,
      })
      .from(testCases)
      .where(and(eq(testCases.projectId, projectId), inArray(testCases.id, idChunk)));
    for (const row of rows) {
      rowsById.set(row.id, row);
    }
  }

  const at = now();
  const result: PageBulkResult = { updated: 0, skipped: 0, errors: [], excluded: 0 };
  const writes: Array<ReturnType<typeof bulkWrite>> = [];
  for (const id of uniqueIds) {
    const row = rowsById.get(id);
    if (!row) {
      result.errors.push({ id, code: 'NOT_FOUND', message: 'test case not found' });
      continue;
    }
    const status = statusSchema.parse(row.status);
    const decision = applyBulkAction({ status, ownership: ownershipSchema.parse(row.ownership) }, action);
    if (
      excludeFlagged &&
      decision.kind === 'update' &&
      approvalFlags({ drift: row.drift === 1, isStale: row.isStale === 1 }).length > 0
    ) {
      result.excluded++;
    } else if (decision.kind === 'skip') {
      result.skipped++;
    } else if (decision.kind === 'error') {
      result.errors.push({ id, code: decision.code, message: decision.message });
    } else {
      writes.push(bulkWrite(projectId, actor, { id, status, version: row.version }, decision, at, excludeFlagged));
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
  unflaggedOnly: boolean,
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
          // I-41: a draft that became stale / drifted after the read is not approved by default either.
          unflaggedOnly ? and(eq(testCases.drift, 0), eq(testCases.isStale, 0)) : undefined,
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
    guardedHistoryInsert({ testCaseId: id, actor, ...acceptanceEntry(current.fingerprint, fingerprint) }, at),
  ]);
  if (updated === 0) {
    return { kind: 'conflict' };
  }
  const testCase = await getTestCase(projectId, id);
  return testCase ? { kind: 'ok', testCase } : { kind: 'not_found' };
}

/** What a page pinned when the user reviewed an observation (I-27): the case version and the observation. */
export interface ReviewedObservation {
  version: number;
  observationId: string;
}

export type AcceptObservationResult =
  | { kind: 'ok'; testCase: TestCase }
  | { kind: 'not_found' }
  | { kind: 'no_drift' }
  | { kind: 'invalid_transition' }
  /** The case changed since the review (version, or its drift was resolved meanwhile). */
  | { kind: 'conflict' }
  /** A newer observation arrived since the review: the reviewed one is no longer the latest. */
  | { kind: 'observation_changed' };

/**
 * True while `observationId` is the latest committed observation of the row's mirror origin (the one
 * `latestCommittedObservation` reads; G-04 fence), checked inside the UPDATE so that an observation
 * committed between the read and the batch makes it change nothing (sync commit does not bump the
 * version of a case that already has a drift).
 */
function isLatestObservation(observationId: string): SQL {
  return sql`(
    SELECT o.id FROM test_case_observations o
    INNER JOIN sync_sessions s ON s.token = o.sync_token
    WHERE o.test_case_id = test_cases.id AND s.status = 'committed' AND o.origin = test_cases.mirror_origin
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT 1
  ) = ${observationId}`;
}

/**
 * A human edit (E21, `patchOf` the reviewed observation) and the acceptance of that observation's
 * fingerprint (E24) as ONE guarded UPDATE plus its history entries in one batch (G-03): it applies
 * only while the case is at the reviewed version, still has its drift and the reviewed observation is
 * still the latest; otherwise nothing changes. History is that of the two operations in sequence: the
 * edit's entries (`updated`, a `status_changed` of the status if the patch changes it) then the
 * acceptance's `status_changed` `{drift, fingerprint}`; the version moves by 2 (by 1 when the edit
 * changes nothing and only the acceptance is left), as the two single operations would.
 */
async function editAndAcceptObservation(
  projectId: string,
  id: string,
  actor: string,
  reviewed: ReviewedObservation,
  patchOf: (latest: Observation) => HumanPatch,
): Promise<AcceptObservationResult> {
  const current = await getTestCase(projectId, id);
  if (!current) {
    return { kind: 'not_found' };
  }
  const latest = current.drift ? await latestCommittedObservation(projectId, id) : undefined;
  if (!latest) {
    return { kind: 'no_drift' };
  }
  if (latest.id !== reviewed.observationId) {
    return { kind: 'observation_changed' };
  }
  if (current.version !== reviewed.version) {
    return { kind: 'conflict' };
  }
  const edit = computeHumanPatch(current, patchOf(latest));
  if (!edit.ok) {
    return { kind: 'invalid_transition' };
  }
  const edits = Object.keys(edit.changes).length > 0;
  const at = now();
  // The acceptance is recorded 1 ms after the edit, as the second of two operations: the history
  // (newest first, ties by random id) keeps it above the edit's entries.
  const entries = [
    ...buildHistoryEntries(edit.changes, edit.statusChange).map((entry) => ({ entry, at })),
    { entry: acceptanceEntry(current.fingerprint, latest.fingerprint), at: at + 1 },
  ];
  const [updated = 0] = await batchChanges([
    db
      .update(testCases)
      .set({
        ...(edits ? humanEditColumns(edit, at) : { humanUpdatedAt: at }),
        fingerprint: latest.fingerprint,
        drift: 0,
        version: sql`${testCases.version} + ${edits ? 2 : 1}`,
      })
      .where(
        and(
          eq(testCases.id, id),
          eq(testCases.projectId, projectId),
          eq(testCases.version, reviewed.version),
          eq(testCases.drift, 1),
          isLatestObservation(latest.id),
        ),
      ),
    ...entries.map((item) => guardedHistoryInsert({ testCaseId: id, actor, ...item.entry }, item.at)),
  ]);
  if (updated === 0) {
    const newest = await latestCommittedObservation(projectId, id);
    return newest && newest.id !== latest.id ? { kind: 'observation_changed' } : { kind: 'conflict' };
  }
  const testCase = await getTestCase(projectId, id);
  return testCase ? { kind: 'ok', testCase } : { kind: 'not_found' };
}

/**
 * 「観測内容を採用」 (I-08, I-27): Given / When / Then / parameters := the reviewed observation's (the
 * fields the Diff compares) and its fingerprint accepted, atomically (`editAndAcceptObservation`).
 * When the content already matches only the acceptance is written.
 */
export function adoptObservation(
  projectId: string,
  id: string,
  actor: string,
  reviewed: ReviewedObservation,
): Promise<AcceptObservationResult> {
  return editAndAcceptObservation(projectId, id, actor, reviewed, (latest) => ({
    given: latest.observed.given,
    when: latest.observed.when,
    then: latest.observed.then,
    parameters: latest.observed.parameters,
  }));
}

/**
 * 「保存して drift を解消」 (I-29): the edit page's patch saved and the reviewed observation's
 * fingerprint accepted, atomically (`editAndAcceptObservation`). The patch is the user's, checked
 * like `updateTestCase` (an invalid status transition rejects it).
 */
export function updateAndAcceptObservation(
  projectId: string,
  id: string,
  actor: string,
  reviewed: ReviewedObservation,
  patch: HumanPatch,
): Promise<AcceptObservationResult> {
  return editAndAcceptObservation(projectId, id, actor, reviewed, () => patch);
}

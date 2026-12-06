// The test case of a `/projects/:pid/testcases/:id/**` page and its tab data, for loaders and actions.
import type { CloudContext } from 'void';
import { HTTPException } from 'hono/http-exception';
import { now } from '../../server/clock';
import { getConfig } from '../../server/config';
import { computeCanonicalIsStale } from '../../domain/sync-commit';
import type { Capability } from '../../domain/rbac';
import {
  getTestCase,
  getTestCaseDiff,
  listHistory,
  listIdentities,
  nextInList,
  queuePosition,
} from '../../server/testcases';
import type { Identity, ReviewedObservation, TestCase, TestCaseDiff } from '../../server/testcases';
import type { ObservationTrace, TabData, TabName } from '../components/testcase-detail';
import { TABS } from '../components/testcase-detail';
import { QUEUE_END, listContext, parseListContext, withSearch } from '../testcase-list';
import { projectUrls, testCaseUrls } from '../urls';
import type { ReviewQueue } from '../testcase-list';
import { formString, pickEnum } from './page';
import type { FormBody } from './page';
import type { PageProjectContext } from './project';
import { requirePageProjectContext } from './project';

/** History page size of the detail page (legacy: 20). */
const HISTORY_PAGE_SIZE = 20;

export interface PageTestCaseContext extends PageProjectContext {
  tc: TestCase;
}

/** Capability and project as `requirePageProjectContext`, then the `:id` test case of the project (else 404). */
export async function requirePageTestCase(c: CloudContext, capability?: Capability): Promise<PageTestCaseContext> {
  const ctx = await requirePageProjectContext(c, capability);
  const tc = await getTestCase(ctx.project.id, c.req.param('id') ?? '');
  if (!tc) {
    throw new HTTPException(404, { message: 'test case not found' });
  }
  return { ...ctx, tc };
}

export function tabOf(c: CloudContext): TabName {
  return pickEnum(c.req.query('tab'), TABS) ?? 'basic-info';
}

const notFound = () => new HTTPException(404, { message: 'test case not found' });

export async function loadTab(c: CloudContext, tc: TestCase, tab: TabName): Promise<TabData> {
  switch (tab) {
    case 'diff': {
      const diff = await getTestCaseDiff(tc.projectId, tc.id);
      if (!diff) {
        throw notFound();
      }
      return { tab, diff, now: now() };
    }
    case 'history': {
      const limit = Number(c.req.query('limit'));
      const pageSize = Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : HISTORY_PAGE_SIZE;
      const history = await listHistory(tc.projectId, tc.id, {
        cursor: c.req.query('cursor') || undefined,
        limit: pageSize,
      });
      if (!history) {
        throw notFound();
      }
      return { tab, history, limit: pageSize };
    }
    case 'identities': {
      const identities = await listIdentities(tc.projectId, tc.id);
      if (!identities) {
        throw notFound();
      }
      return { tab, identities };
    }
    default:
      return { tab };
  }
}

/** The normalised list context (`?from=`) of a detail page request ('' = the unfiltered list). */
export function contextOf(c: CloudContext): string {
  return listContext(parseListContext(c.req.query('from')));
}

/**
 * The review queue of a detail page: where the case sits in the list its `from` context names, and
 * its neighbours there (one batched read; see `queuePosition`).
 */
export async function loadQueue(tc: TestCase, from: string): Promise<ReviewQueue> {
  const position = await queuePosition(tc.projectId, parseListContext(from).filters, tc);
  return { from, ...position };
}

/**
 * When the case was last observed, for the header's 観測 trace (drift「18分前」, stale「14日前から未観測」):
 * the newest `last_seen_at` of its identities, as the list rows read it, and whether it is an approved case no
 * agent observes any more (観測なし, the list's `unobserved` rule). Read-only; `identities` may be the rows
 * the page already loaded.
 */
export async function loadTrace(tc: TestCase, identities?: ReadonlyArray<Identity>): Promise<ObservationTrace> {
  const rows = identities ?? (await listIdentities(tc.projectId, tc.id)) ?? [];
  let lastSeenAt: number | null = null;
  for (const row of rows) {
    if (row.lastSeenAt !== null && (lastSeenAt === null || row.lastSeenAt > lastSeenAt)) {
      lastSeenAt = row.lastSeenAt;
    }
  }
  const at = now();
  // Same rule as the list (`unobserved=true`, I-30): approved, not marked stale, and the sync rollup
  // would call it stale (all live identities stale, at least one live).
  const unobserved =
    tc.status === 'approved' && !tc.isStale && computeCanonicalIsStale(rows, at, getConfig().identityTtlMs);
  return { lastSeenAt, unobserved, now: at };
}

/**
 * The `next` of an 「承認して次へ」 request: a case id of the project, `list` (the queue ends: back to the
 * list), or null (absent or not a case of this project: the plain status change). Never a URL, so the
 * redirect built from it stays inside the project.
 */
export async function validNext(projectId: string, next: string | undefined): Promise<string | null> {
  if (next === QUEUE_END) {
    return QUEUE_END;
  }
  if (!next) {
    return null;
  }
  return (await getTestCase(projectId, next)) ? next : null;
}

/**
 * Where a queue action (承認して次へ, drift 解消, 観測内容を採用, アーカイブ) continues (I-20): the next case
 * of the `from` queue, or `list` at its end. Null without a list context (a case opened directly or
 * from the unfiltered list stays on the page). Read after the action: the case may have left the
 * filter, its neighbours still place it. One row read (`nextInList`), not the queue bar's counts (I-34).
 */
export async function nextInQueue(tc: TestCase, from: string): Promise<string | null> {
  if (from === '') {
    return null;
  }
  return (await nextInList(tc.projectId, parseListContext(from).filters, tc)) ?? QUEUE_END;
}

/**
 * The redirect after a queue step: `next` (a case id) keeps the list context, `list` goes back to the
 * list with its own query; `flash` (a fixed key) is appended either way.
 */
export function queueStepUrl(projectId: string, from: string, next: string, flash?: string) {
  if (next === QUEUE_END) {
    const params = new URLSearchParams(from);
    if (flash) {
      params.set('flash', flash);
    }
    return withSearch(projectUrls(projectId).testcases, params);
  }
  const params = new URLSearchParams(from === '' ? [] : [['from', from]]);
  if (flash) {
    params.set('flash', flash);
  }
  return withSearch(testCaseUrls(projectId, next).detail, params);
}

/**
 * What a form pinned of the observation the user reviewed (I-27): hidden `version` and `observation`
 * (its id). A missing or malformed value never matches the stored case.
 */
export function reviewedObservationOf(body: FormBody): ReviewedObservation {
  const version = Number(formString(body, 'version'));
  return { version: Number.isInteger(version) ? version : -1, observationId: formString(body, 'observation') };
}

/** The latest observation behind a drift (for the edit page's prefill and reference pane); null without drift. */
export async function loadDriftObservation(tc: TestCase): Promise<NonNullable<TestCaseDiff['latest']> | null> {
  if (!tc.drift) {
    return null;
  }
  return (await getTestCaseDiff(tc.projectId, tc.id))?.latest ?? null;
}

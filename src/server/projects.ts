import { projects, syncSessions, testCases } from '@schema';
import type { ProjectRow } from '@schema';
import { and, db, eq, inArray, ne, sql } from 'void/db';
import { now } from './clock';
import { chunk, maxRowsPerStatement } from './db-utils';
import { unobservedApproved } from './testcases';

export interface ProjectWithCount extends ProjectRow {
  /** Test cases that are not archived. */
  testcaseCount: number;
}

/** Projects of an organization, oldest first, with their non-archived test case counts. */
export async function listProjects(organizationId: string): Promise<Array<ProjectWithCount>> {
  const counts = db
    .select({ projectId: testCases.projectId, n: sql<number>`count(*)`.as('n') })
    .from(testCases)
    .where(ne(testCases.status, 'archived'))
    .groupBy(testCases.projectId)
    .as('counts');
  const rows = await db
    .select({ project: projects, n: counts.n })
    .from(projects)
    .leftJoin(counts, eq(counts.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(projects.createdAt);
  return rows.map(({ project, n }) => ({ ...project, testcaseCount: n ?? 0 }));
}

/** One project of the S-06 overview hub: what needs attention and when an agent last synced. */
export interface ProjectOverview {
  id: string;
  name: string;
  repoUrl: string | null;
  /** Every test case, archived included: the S-08 list's unfiltered 「全 n 件」. */
  total: number;
  /** Every draft, whoever touched it (the S-08 要レビュー link: `status=draft`). */
  review: number;
  /** The machine-owned part of `review` (自動取り込み: `status=draft&ownership=machine`). */
  reviewMachine: number;
  /** Not archived, with drift (the S-08 drift link: `drift=true&archived=false`). */
  drift: number;
  /** Not archived, stale (the S-08 stale link: `is_stale=true&archived=false`). */
  stale: number;
  /**
   * Approved, not marked stale, and no agent observes it any more (the S-08 観測なし link:
   * `unobserved=true`, I-30 / I-38). Never counted in `stale` as well.
   */
  unobserved: number;
  /** The newest committed sync session of any origin; null when no agent has synced yet. */
  lastSync: { at: number; origin: string } | null;
}

/**
 * Project ids per aggregation statement (G-01): one bound parameter per id, plus headroom for the
 * literals Drizzle binds: 7 in the 要レビュー / drift / stale counters, 4 in the 観測なし counter
 * ('approved', 0 and the identity TTL cutoff twice), 1 in `status = 'committed'`. 12, kept at 20.
 */
const OVERVIEW_IDS_PER_STATEMENT = maxRowsPerStatement(1, 20);

/**
 * The attention counters of many projects in one grouped pass. Each counts exactly the rows its S-08
 * link shows (`ATTENTION_FILTERS` in src/ui/testcase-list.ts; tests/db/projects-tokens.test.ts holds
 * them equal). `review` is every draft, unlike the REST sync status `unreviewed` (machine drafts only).
 */
function overviewCounts(ids: Array<string>) {
  const unobserved = unobservedApproved(now()) ?? sql`0`;
  const notArchived = ne(testCases.status, 'archived');
  const draft = eq(testCases.status, 'draft');
  return db
    .select({
      projectId: testCases.projectId,
      total: sql<number>`count(*)`,
      review: sql<number>`coalesce(sum(${draft}), 0)`,
      reviewMachine: sql<number>`coalesce(sum(${and(draft, eq(testCases.ownership, 'machine'))}), 0)`,
      drift: sql<number>`coalesce(sum(${and(eq(testCases.drift, 1), notArchived)}), 0)`,
      stale: sql<number>`coalesce(sum(${and(eq(testCases.isStale, 1), notArchived)}), 0)`,
      unobserved: sql<number>`coalesce(sum(${unobserved}), 0)`,
    })
    .from(testCases)
    .where(inArray(testCases.projectId, ids))
    .groupBy(testCases.projectId);
}

/**
 * The newest committed session of each project. SQLite returns the bare `origin` column from the row
 * that holds `max(committed_at)`; the scan stays inside ix_sync_project_origin_committed (covering).
 */
function latestSyncs(ids: Array<string>) {
  return db
    .select({
      projectId: syncSessions.projectId,
      origin: syncSessions.origin,
      at: sql<number | null>`max(${syncSessions.committedAt})`,
    })
    .from(syncSessions)
    .where(and(eq(syncSessions.status, 'committed'), inArray(syncSessions.projectId, ids)))
    .groupBy(syncSessions.projectId);
}

/**
 * The organization's projects with their attention counters and last sync, oldest first. A constant
 * number of statements, not one per project: the projects, then two grouped aggregations per chunk of
 * project ids.
 */
export async function listProjectOverviews(organizationId: string): Promise<Array<ProjectOverview>> {
  const rows = await db
    .select({ id: projects.id, name: projects.name, repoUrl: projects.repoUrl })
    .from(projects)
    .where(eq(projects.organizationId, organizationId))
    .orderBy(projects.createdAt, projects.id);
  const idChunks = chunk(
    rows.map((r) => r.id),
    OVERVIEW_IDS_PER_STATEMENT,
  );
  const results = await Promise.all(idChunks.map((ids) => Promise.all([overviewCounts(ids), latestSyncs(ids)])));
  const counts = new Map(results.flatMap(([c]) => c.map((r) => [r.projectId, r] as const)));
  const syncs = new Map(results.flatMap(([, s]) => s.map((r) => [r.projectId, r] as const)));
  return rows.map((p) => {
    const c = counts.get(p.id);
    const s = syncs.get(p.id);
    return {
      ...p,
      total: c?.total ?? 0,
      review: c?.review ?? 0,
      reviewMachine: c?.reviewMachine ?? 0,
      drift: c?.drift ?? 0,
      stale: c?.stale ?? 0,
      unobserved: c?.unobserved ?? 0,
      lastSync: s && s.at !== null ? { at: s.at, origin: s.origin } : null,
    };
  });
}

export type AttentionCounts = Pick<ProjectOverview, 'review' | 'reviewMachine' | 'drift' | 'stale' | 'unobserved'>;

/** The attention counters of one project (the S-08 summary, 観測なし included; the hub's definitions). */
export async function projectAttention(projectId: string): Promise<AttentionCounts> {
  const [c] = await overviewCounts([projectId]);
  return {
    review: c?.review ?? 0,
    reviewMachine: c?.reviewMachine ?? 0,
    drift: c?.drift ?? 0,
    stale: c?.stale ?? 0,
    unobserved: c?.unobserved ?? 0,
  };
}

/**
 * The project with this id inside the organization, or undefined (also for another organization's
 * project: callers answer 404 and never reveal that it exists).
 */
export async function findProject(organizationId: string, projectId: string): Promise<ProjectRow | undefined> {
  const [row] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)));
  return row;
}

export async function createProject(
  organizationId: string,
  input: { name: string; repoUrl: string | null },
): Promise<ProjectRow> {
  const createdAt = now();
  const row: ProjectRow = {
    id: crypto.randomUUID(),
    organizationId,
    name: input.name,
    repoUrl: input.repoUrl,
    createdAt,
    updatedAt: createdAt,
  };
  await db.insert(projects).values(row);
  return row;
}

/**
 * Updates name and/or repo URL (undefined = unchanged, `repoUrl: null` = clear); `updated_at`
 * always moves. Undefined when the project is not in the organization.
 */
export async function updateProject(
  organizationId: string,
  projectId: string,
  patch: { name?: string; repoUrl?: string | null },
): Promise<ProjectRow | undefined> {
  const [row] = await db
    .update(projects)
    .set({ name: patch.name, repoUrl: patch.repoUrl, updatedAt: now() })
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .returning();
  return row;
}

/** API shape of a project; `testcase_count` only in list items (POST/PATCH responses omit it). */
export function toProjectJson(row: ProjectRow, testcaseCount?: number) {
  const base = { id: row.id, name: row.name, repo_url: row.repoUrl };
  const timestamps = { created_at: row.createdAt, updated_at: row.updatedAt };
  return testcaseCount === undefined
    ? { ...base, ...timestamps }
    : { ...base, testcase_count: testcaseCount, ...timestamps };
}

import { projects, testCases } from '@schema';
import type { ProjectRow } from '@schema';
import { and, db, eq, ne, sql } from 'void/db';
import { now } from './clock';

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

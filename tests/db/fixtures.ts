// Minimal row factories for DB tests. Columns not given get valid defaults.
import type { testCases } from '@schema';
import { organizations, projects } from '@schema';
import { currentTestDatabase } from './current';

type NewTestCase = typeof testCases.$inferInsert;

export async function insertOrganization(id = crypto.randomUUID()): Promise<string> {
  await currentTestDatabase()
    .db.insert(organizations)
    .values({ id, name: `org-${id}`, createdAt: 1, updatedAt: 1 });
  return id;
}

export async function insertProject(organizationId: string, id = crypto.randomUUID()): Promise<string> {
  await currentTestDatabase()
    .db.insert(projects)
    .values({ id, organizationId, name: `project-${id}`, createdAt: 1, updatedAt: 1 });
  return id;
}

export function testCaseRow(projectId: string, overrides: Partial<NewTestCase> = {}): NewTestCase {
  return {
    id: crypto.randomUUID(),
    projectId,
    title: 'title',
    category: 'normal',
    given: 'given',
    when: 'when',
    then: 'then',
    ownership: 'human',
    createdOrigin: 'ui',
    createdAt: 1,
    ...overrides,
  };
}

/**
 * Message of the D1 error behind a failed query. Drizzle wraps driver errors in "Failed query: …"
 * and keeps the D1 error (e.g. "UNIQUE constraint failed", "too many SQL variables") as `cause`.
 */
export async function d1ErrorMessage(query: PromiseLike<unknown>): Promise<string> {
  try {
    await query;
  } catch (error) {
    let current: unknown = error;
    while (current instanceof Error && current.cause instanceof Error) {
      current = current.cause;
    }
    return current instanceof Error ? current.message : String(current);
  }
  throw new Error('expected the query to fail');
}

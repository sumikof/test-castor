import { defineHandler } from 'void';
import { createProjectInput } from '../../../../src/schemas/accounts';
import { requireApiActor } from '../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../src/server/auth/rbac';
import { createProject, listProjects, toProjectJson } from '../../../../src/server/projects';
import { parseJsonBody } from '../../../../src/server/validation';

/** E11: projects of the caller's organization with non-archived test case counts. */
export const GET = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['project.read'] });
  const rows = await listProjects(user.organizationId);
  return c.json({ items: rows.map((row) => toProjectJson(row, row.testcaseCount)) });
});

/** E12: create a project (names need not be unique). */
export const POST = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['project.write'] });
  const input = await parseJsonBody(c, createProjectInput);
  const project = await createProject(user.organizationId, { name: input.name, repoUrl: input.repo_url ?? null });
  return c.json(toProjectJson(project), 201);
});

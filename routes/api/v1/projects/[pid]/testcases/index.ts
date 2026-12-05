import { defineHandler } from 'void';
import { createTestCaseInput, listTestCasesQuery } from '../../../../../../src/schemas/testcases';
import { historyActor, requireApiActor, resolveProject } from '../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../src/server/auth/rbac';
import { etagOf, toPageJson, toTestCaseJson, toTestCaseListItemJson } from '../../../../../../src/server/serializers';
import { createTestCase, listTestCases } from '../../../../../../src/server/testcases';
import { parseInput, parseJsonBody } from '../../../../../../src/server/validation';

/** E17: filtered list, newest first, keyset-paginated with an exact total. */
export const GET = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session', 'token'], role: CAPABILITY_MIN_ROLE['testcase.read'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const { cursor, limit, ...filters } = parseInput(listTestCasesQuery, c.req.query());
  const page = await listTestCases(project.id, filters, { cursor, limit });
  return c.json(toPageJson(page, toTestCaseListItemJson));
});

/** E18: manual creation (session only: a bearer token gets 403). */
export const POST = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['testcase.write'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const input = await parseJsonBody(c, createTestCaseInput);
  const testCase = await createTestCase(project.id, historyActor(actor), input);
  c.header('ETag', etagOf(testCase.version));
  return c.json(toTestCaseJson(testCase), 201);
});

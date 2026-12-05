import { defineHandler } from 'void';
import { renderGherkin } from '../../../../../../../src/domain/gherkin';
import { patchTestCaseInput } from '../../../../../../../src/schemas/testcases';
import { historyActor, requireApiActor, resolveProject } from '../../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../../../src/server/errors';
import { etagOf, toTestCaseJson, versionFromIfMatch } from '../../../../../../../src/server/serializers';
import { archiveTestCase, getTestCase, humanPatchOf, updateTestCase } from '../../../../../../../src/server/testcases';
import { parseJsonBody } from '../../../../../../../src/server/validation';

/** E19: the test case with its ETag, or `?format=gherkin` as text/plain (no ETag). */
export const GET = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session', 'token'], role: CAPABILITY_MIN_ROLE['testcase.read'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const testCase = await getTestCase(project.id, c.req.param('id') ?? '');
  if (!testCase) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  if (c.req.query('format') === 'gherkin') {
    return c.text(renderGherkin(testCase), 200, { 'Content-Type': 'text/plain; charset=utf-8' });
  }
  c.header('ETag', etagOf(testCase.version));
  return c.json(toTestCaseJson(testCase));
});

/** E21: human edit; `If-Match` required (428), stale version 409, invalid status transition 422. */
export const PATCH = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['testcase.write'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const input = await parseJsonBody(c, patchTestCaseInput);
  const expectedVersion = versionFromIfMatch(c.req.header('if-match'));
  if (expectedVersion === null) {
    throw new ApiError('PRECONDITION_REQUIRED', 'If-Match header required');
  }
  const result = await updateTestCase(
    project.id,
    c.req.param('id') ?? '',
    historyActor(actor),
    expectedVersion,
    humanPatchOf(input),
  );
  if (result.kind === 'not_found') {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  if (result.kind === 'invalid_transition') {
    throw new ApiError('VALIDATION_FAILED', 'invalid status transition');
  }
  if (result.kind === 'conflict') {
    throw new ApiError('OCC_CONFLICT', 'version mismatch');
  }
  c.header('ETag', etagOf(result.testCase.version));
  return c.json(toTestCaseJson(result.testCase));
});

/** E22: archive (idempotent, no `If-Match`). */
export const DELETE = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['testcase.write'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const testCase = await archiveTestCase(project.id, c.req.param('id') ?? '', historyActor(actor));
  if (!testCase) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  c.header('ETag', etagOf(testCase.version));
  return c.json(toTestCaseJson(testCase));
});

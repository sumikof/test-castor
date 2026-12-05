import { defineHandler } from 'void';
import { historyActor, requireApiActor, resolveProject } from '../../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../../../src/server/errors';
import { etagOf, toAcceptFingerprintJson, versionFromIfMatch } from '../../../../../../../src/server/serializers';
import { acceptFingerprint } from '../../../../../../../src/server/testcases';

/** E24: accept the drift (`If-Match` required; no drift → 422 NO_DRIFT). */
export const POST = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['testcase.write'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const expectedVersion = versionFromIfMatch(c.req.header('if-match'));
  if (expectedVersion === null) {
    throw new ApiError('PRECONDITION_REQUIRED', 'If-Match header required');
  }
  const result = await acceptFingerprint(project.id, c.req.param('id') ?? '', historyActor(actor), expectedVersion);
  if (result.kind === 'not_found') {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  if (result.kind === 'no_drift') {
    throw new ApiError('NO_DRIFT', 'test case has no drift to accept');
  }
  if (result.kind === 'conflict') {
    throw new ApiError('OCC_CONFLICT', 'version mismatch');
  }
  c.header('ETag', etagOf(result.testCase.version));
  return c.json(toAcceptFingerprintJson(result.testCase));
});

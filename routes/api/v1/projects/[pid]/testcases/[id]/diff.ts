import { defineHandler } from 'void';
import { requireApiActor, resolveProject } from '../../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../../../src/server/errors';
import { toDiffJson } from '../../../../../../../src/server/serializers';
import { getTestCaseDiff } from '../../../../../../../src/server/testcases';

/** E27: canonical scenario vs the latest committed observation. */
export const GET = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session', 'token'], role: CAPABILITY_MIN_ROLE['testcase.read'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const diff = await getTestCaseDiff(project.id, c.req.param('id') ?? '');
  if (!diff) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  return c.json(toDiffJson(diff));
});

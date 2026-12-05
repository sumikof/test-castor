import { defineHandler } from 'void';
import { requireApiActor, resolveProject } from '../../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../../../src/server/errors';
import { toIdentityJson } from '../../../../../../../src/server/serializers';
import { listIdentities } from '../../../../../../../src/server/testcases';

/** E25: the (origin, external_ref) identities of the test case. */
export const GET = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session', 'token'], role: CAPABILITY_MIN_ROLE['testcase.read'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const identities = await listIdentities(project.id, c.req.param('id') ?? '');
  if (!identities) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  return c.json({ items: identities.map(toIdentityJson) });
});

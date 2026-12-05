import { defineHandler } from 'void';
import { observationsQuery } from '../../../../../../../src/schemas/testcases';
import { requireApiActor, resolveProject } from '../../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../../../src/server/errors';
import { toObservationJson, toPageJson } from '../../../../../../../src/server/serializers';
import { listObservations } from '../../../../../../../src/server/testcases';
import { parseInput } from '../../../../../../../src/server/validation';

/** E26: committed observations, newest first, optionally of one origin. */
export const GET = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session', 'token'], role: CAPABILITY_MIN_ROLE['testcase.read'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const query = parseInput(observationsQuery, c.req.query());
  const page = await listObservations(project.id, c.req.param('id') ?? '', query);
  if (!page) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  return c.json(toPageJson(page, toObservationJson));
});

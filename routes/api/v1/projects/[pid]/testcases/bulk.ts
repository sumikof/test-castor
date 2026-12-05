import { defineHandler } from 'void';
import { bulkInput } from '../../../../../../src/schemas/testcases';
import { historyActor, requireApiActor, resolveProject } from '../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../src/server/auth/rbac';
import { bulkAction } from '../../../../../../src/server/testcases';
import { parseJsonBody } from '../../../../../../src/server/validation';

/** E23: approve / archive / restore up to 100 test cases: `{updated, skipped, errors}`. */
export const POST = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['testcase.write'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const { ids, action } = await parseJsonBody(c, bulkInput);
  return c.json(await bulkAction(project.id, ids, action, historyActor(actor)));
});

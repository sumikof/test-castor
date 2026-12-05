import { defineHandler } from 'void';
import { patchProjectInput } from '../../../../../src/schemas/accounts';
import { requireApiActor, resolveProject } from '../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../src/server/errors';
import { toProjectJson, updateProject } from '../../../../../src/server/projects';
import { parseJsonBody } from '../../../../../src/server/validation';

/** E13: rename / change or clear the repository URL (another organization's project → 404). */
export const PATCH = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['project.write'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const patch = await parseJsonBody(c, patchProjectInput);
  const updated = await updateProject(actor.user.organizationId, project.id, {
    name: patch.name,
    repoUrl: patch.repo_url,
  });
  if (!updated) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  return c.json(toProjectJson(updated));
});

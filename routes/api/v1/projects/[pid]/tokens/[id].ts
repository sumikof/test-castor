import { defineHandler } from 'void';
import { requireApiActor, resolveProject } from '../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../../src/server/errors';
import { revokeToken } from '../../../../../../src/server/tokens';

/** E16: idempotent revoke (a repeat returns the first `revoked_at`); unknown or other project → 404. */
export const DELETE = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['token.manage'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const revoked = await revokeToken(project.id, c.req.param('id') ?? '');
  if (!revoked) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  return c.json({ id: revoked.id, name: revoked.name, revoked_at: revoked.revokedAt });
});

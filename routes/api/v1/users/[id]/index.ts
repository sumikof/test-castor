import { defineHandler } from 'void';
import { patchUserInput } from '../../../../../src/schemas/accounts';
import { requireApiActor } from '../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../src/server/errors';
import { findUser, toUserJson, updateUser } from '../../../../../src/server/users';
import { parseJsonBody } from '../../../../../src/server/validation';

const role = CAPABILITY_MIN_ROLE['user.manage'];

/** E08: one user of the caller's organization (404 for any other). */
export const GET = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'], role });
  const target = await findUser(user.organizationId, c.req.param('id') ?? '');
  if (!target) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  return c.json(toUserJson(target));
});

/** E09: display name and/or role (last-admin guard; a role change ends the user's sessions). */
export const PATCH = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'], role });
  const patch = await parseJsonBody(c, patchUserInput);
  const result = await updateUser(user.organizationId, c.req.param('id') ?? '', {
    role: patch.role,
    displayName: patch.display_name,
  });
  if (result.kind === 'not_found') {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  if (result.kind === 'last_admin') {
    throw new ApiError('VALIDATION_FAILED', 'cannot demote the last admin');
  }
  return c.json(toUserJson(result.user));
});

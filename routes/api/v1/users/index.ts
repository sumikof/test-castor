import { defineHandler } from 'void';
import { createUserInput } from '../../../../src/schemas/accounts';
import { requireApiActor } from '../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../src/server/auth/rbac';
import { ApiError } from '../../../../src/server/errors';
import { createUser, listUsers, toUserJson } from '../../../../src/server/users';
import { parseJsonBody } from '../../../../src/server/validation';

const role = CAPABILITY_MIN_ROLE['user.manage'];

/** E06: users of the caller's organization. */
export const GET = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'], role });
  const rows = await listUsers(user.organizationId);
  return c.json({ items: rows.map(toUserJson) });
});

/** E07: create a user (email unique per organization, case-sensitive). */
export const POST = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'], role });
  const input = await parseJsonBody(c, createUserInput);
  const created = await createUser(user.organizationId, {
    email: input.email,
    password: input.password,
    displayName: input.display_name,
    role: input.role,
  });
  if (created === 'email_taken') {
    throw new ApiError('VALIDATION_FAILED', 'email already exists', [{ path: 'email', msg: 'already exists' }]);
  }
  return c.json(toUserJson(created), 201);
});

import { defineHandler } from 'void';
import { resetPasswordInput } from '../../../../../src/schemas/accounts';
import { requireApiActor } from '../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../src/server/auth/rbac';
import { ApiError } from '../../../../../src/server/errors';
import { resetUserPassword } from '../../../../../src/server/users';
import { parseJsonBody } from '../../../../../src/server/validation';

/** E10: admin sets a new password; every session of the target ends. */
export const POST = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['user.manage'] });
  const { new_password: newPassword } = await parseJsonBody(c, resetPasswordInput);
  if (!(await resetUserPassword(user.organizationId, c.req.param('id') ?? '', newPassword))) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  return c.json({ message: 'password_reset' });
});

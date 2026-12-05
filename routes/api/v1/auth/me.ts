import { defineHandler } from 'void';
import { requireApiActor } from '../../../../src/server/auth/guards';

/** E04: the signed-in user (unwrapped). */
export const GET = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'] });
  return c.json({
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    role: user.role,
    organization_id: user.organizationId,
  });
});

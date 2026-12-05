import { defineHandler } from 'void';
import { requireApiActor } from '../../../../src/server/auth/guards';
import { clearSessionCookie } from '../../../../src/server/auth/session-cookie';
import { deleteSession } from '../../../../src/server/auth/sessions';

/** E03: ends the current session only. */
export const POST = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'] });
  await deleteSession(user.sessionId);
  clearSessionCookie(c);
  return c.body(null, 204);
});

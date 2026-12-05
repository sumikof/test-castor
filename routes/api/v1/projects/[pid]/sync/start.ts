import { defineHandler } from 'void';
import { MAX_CHUNK_SIZE, syncStartInput } from '../../../../../../src/schemas/sync';
import { requireApiActor, resolveProject } from '../../../../../../src/server/auth/guards';
import { now } from '../../../../../../src/server/clock';
import { ApiError } from '../../../../../../src/server/errors';
import { consumeSyncRateLimit } from '../../../../../../src/server/rate-limit';
import { startSyncSession } from '../../../../../../src/server/sync/sessions';
import { parseJsonBody } from '../../../../../../src/server/validation';

/** E28: open a sync session for an origin (token only; one active session per origin). */
export const POST = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['token'] });
  await consumeSyncRateLimit(c, actor.token.tokenId);
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const { origin } = await parseJsonBody(c, syncStartInput);
  const at = now();
  const result = await startSyncSession(project.id, origin, at);
  if (result.kind === 'duplicate') {
    throw new ApiError('DUPLICATE_SYNC_SESSION', 'an active sync session already exists for this (project, origin)');
  }
  return c.json(
    {
      sync_token: result.session.token,
      expires_at: result.session.expiresAt,
      server_time: at,
      max_chunk_size: MAX_CHUNK_SIZE,
    },
    201,
  );
});

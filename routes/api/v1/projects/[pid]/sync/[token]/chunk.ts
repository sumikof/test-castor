import { defineHandler } from 'void';
import { syncChunkInput } from '../../../../../../../src/schemas/sync';
import { requireApiActor, resolveProject } from '../../../../../../../src/server/auth/guards';
import { now } from '../../../../../../../src/server/clock';
import { consumeSyncRateLimit } from '../../../../../../../src/server/rate-limit';
import { appendSyncChunk } from '../../../../../../../src/server/sync/chunk';
import { sessionGoneError } from '../../../../../../../src/server/sync/sessions';
import { parseJsonBody } from '../../../../../../../src/server/validation';

/** E29: append up to 500 observations; each is `inserted` (changed) or `duplicate`. */
export const POST = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['token'] });
  await consumeSyncRateLimit(c, actor.token.tokenId);
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const { observations } = await parseJsonBody(c, syncChunkInput);
  const result = await appendSyncChunk(project.id, c.req.param('token') ?? '', observations, now());
  if (result.kind === 'gone') {
    throw sessionGoneError(result.reason);
  }
  return c.json({
    accepted: result.received.length,
    received: result.received.map((r) => ({ external_ref: r.externalRef, outcome: r.outcome })),
  });
});

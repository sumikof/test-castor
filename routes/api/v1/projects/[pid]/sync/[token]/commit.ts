import { defineHandler } from 'void';
import { historyActor, requireApiActor, resolveProject } from '../../../../../../../src/server/auth/guards';
import { now } from '../../../../../../../src/server/clock';
import { getConfig } from '../../../../../../../src/server/config';
import { consumeSyncRateLimit } from '../../../../../../../src/server/rate-limit';
import { toSyncMappingJson } from '../../../../../../../src/server/serializers';
import { commitSync } from '../../../../../../../src/server/sync/commit';
import { sessionGoneError } from '../../../../../../../src/server/sync/sessions';

/** E30: run one commit window: 202 while work remains, then 200 with the mappings (idempotent). */
export const POST = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['token'] });
  await consumeSyncRateLimit(c, actor.token.tokenId);
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const config = getConfig();
  const result = await commitSync(project.id, c.req.param('token') ?? '', {
    actor: historyActor(actor),
    at: now(),
    windowLimit: config.commitWindowLimit,
    identityTtlMs: config.identityTtlMs,
  });
  if (result.kind === 'gone') {
    throw sessionGoneError(result.reason);
  }
  if (result.kind === 'in_progress') {
    return c.json({ status: 'in_progress', more: true }, 202);
  }
  return c.json({
    status: 'completed',
    staled_count: result.staledCount,
    more: false,
    mappings: result.mappings.map(toSyncMappingJson),
  });
});

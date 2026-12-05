import { defineHandler } from 'void';
import { requireApiActor, resolveProject } from '../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../src/server/auth/rbac';
import { toSyncStatusJson } from '../../../../../../src/server/serializers';
import { getSyncStatus } from '../../../../../../src/server/sync/status';

/** E31: latest committed summary per origin and the current review backlog. */
export const GET = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session', 'token'], role: CAPABILITY_MIN_ROLE['sync.status'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  return c.json(toSyncStatusJson(await getSyncStatus(project.id)));
});

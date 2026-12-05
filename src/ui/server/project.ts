// The project of a `/projects/:pid/**` page, for loaders and actions.
import type { CloudContext } from 'void';
import type { Capability } from '../../domain/rbac';
import type { SessionUser } from '../../server/auth/sessions';
import { requirePageProject, requirePageUser } from '../../server/auth/guards';
import type { FrameProject } from '../components/frame';

export interface PageProjectContext {
  user: SessionUser;
  project: FrameProject;
}

/** Signed in with `capability` (if given) and the `:pid` project exists in the organization (else 404). */
export async function requirePageProjectContext(c: CloudContext, capability?: Capability): Promise<PageProjectContext> {
  const user = requirePageUser(c, capability);
  const row = await requirePageProject(user, c.req.param('pid') ?? '');
  return { user, project: { id: row.id, name: row.name } };
}

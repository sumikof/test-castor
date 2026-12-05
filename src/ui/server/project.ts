// The project of a `/projects/:pid/**` page, for loaders and actions.
import type { CloudContext } from 'void';
import type { Role } from '../../schemas/enums';
import type { SessionUser } from '../../server/auth/sessions';
import { requirePageProject, requirePageUser } from '../../server/auth/guards';
import type { FrameProject } from '../components/frame';

export interface PageProjectContext {
  user: SessionUser;
  project: FrameProject;
}

/** Signed in with at least `minRole` and the `:pid` project exists in the organization (else 404). */
export async function requirePageProjectContext(c: CloudContext, minRole?: Role): Promise<PageProjectContext> {
  const user = requirePageUser(c, minRole);
  const row = await requirePageProject(user, c.req.param('pid') ?? '');
  return { user, project: { id: row.id, name: row.name } };
}

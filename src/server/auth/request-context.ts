import type { Role } from '../../schemas/enums';
import type { SessionUser } from './sessions';

/**
 * Per-request authentication state, set by middleware/04.session.ts on every request except
 * bearer-token API calls and the health check (which never look at cookies).
 */
type SessionStatus = 'anonymous' | 'expired' | 'authenticated';

/** The signed-in user as pages see it (`useShared().currentUser`): an explicit field whitelist. */
export interface SharedUser {
  id: string;
  displayName: string;
  email: string;
  role: Role;
  organizationId: string;
}

/**
 * Data shared with every page. Other areas may add fields by augmenting this interface (src/ui/shared.ts),
 * which needs the export.
 * @public
 */
export interface SharedData {
  currentUser: SharedUser | null;
}

declare module 'void' {
  interface CloudContextVariables {
    /** The signed-in user (null when anonymous or for bearer requests). `user` is reserved by Void. */
    currentUser: SessionUser | null;
    sessionStatus: SessionStatus;
    shared: SharedData;
  }
}

export function toSharedUser(user: SessionUser): SharedUser {
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    organizationId: user.organizationId,
  };
}

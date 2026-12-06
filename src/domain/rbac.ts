/**
 * Roles and the capability table (docs/auth-security.md, docs/architecture.md) — the single place
 * that decides which role may do what: API routes (`requireApiActor` role), page loaders/actions (`requirePageUser` capability)
 * and the UI's rendering (`useCapabilities`) all read it. Framework-free so client code can import it.
 * API tokens have no role; a route states whether it accepts them (guards.ts `auth`).
 */

import { ROLES } from '../schemas/enums';
import type { Role } from '../schemas/enums';

const ROLE_RANK: Readonly<Record<Role, number>> = { viewer: 1, editor: 2, admin: 3 };

export function isRole(value: string): value is Role {
  return (ROLES as ReadonlyArray<string>).includes(value);
}

/** True when `role` is at least `minRole` (viewer < editor < admin). */
export function hasRole(role: Role, minRole: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

/** Minimum user role per capability. */
export const CAPABILITY_MIN_ROLE = {
  'project.read': 'viewer',
  'project.write': 'admin',
  'testcase.read': 'viewer',
  'testcase.write': 'editor',
  'sync.status': 'viewer',
  'token.manage': 'admin',
  'user.manage': 'admin',
} as const satisfies Record<string, Role>;

export type Capability = keyof typeof CAPABILITY_MIN_ROLE;

export function can(role: Role, capability: Capability): boolean {
  return hasRole(role, CAPABILITY_MIN_ROLE[capability]);
}

function isCapability(name: string): name is Capability {
  return Object.hasOwn(CAPABILITY_MIN_ROLE, name);
}

const FORBIDDEN_PAGE_PREFIX = 'insufficient role: ';

/**
 * Message of a page's 403 (`requirePageUser`): names the capability that was missing, so the error page
 * can show the role it needs (from this table). Capability names are safe to show.
 */
export function forbiddenPageMessage(capability: Capability): string {
  return `${FORBIDDEN_PAGE_PREFIX}${capability}`;
}

/** The capability a `forbiddenPageMessage` names (undefined for any other message). */
export function capabilityOfForbiddenMessage(message: string): Capability | undefined {
  if (!message.startsWith(FORBIDDEN_PAGE_PREFIX)) {
    return undefined;
  }
  const name = message.slice(FORBIDDEN_PAGE_PREFIX.length);
  return isCapability(name) ? name : undefined;
}

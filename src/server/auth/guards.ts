/**
 * Authentication and authorization guards for API routes and pages.
 *
 * API routes (`routes/api/**`):
 *
 *   const actor = await requireApiActor(c, { auth: ['session', 'token'], role: 'viewer' });
 *   const project = await resolveProject(actor, c.req.param('pid'));
 *
 * - `requireApiActor(c, { auth, role? })` → `UserActor` for `auth: ['session']`, `TokenActor` for
 *   `auth: ['token']`, `ApiActor` (either) for both.
 *   A request with `Authorization: Bearer …` always takes the token path and never looks at cookies:
 *   unknown/revoked/malformed token (e.g. `Bearer<TAB>x`; parsing in ./bearer.ts) → 401 UNAUTHORIZED
 *   "invalid token"; valid token on a route without `'token'` → 403 FORBIDDEN. Without a bearer: route without `'session'` → 401; no valid session →
 *   401 ("session expired" when the row had expired); `role` not met → 403 "insufficient role".
 *   Roles do not apply to tokens. A successful token call updates `last_used_at` (throttled).
 * - `resolveProject(actor, projectId)` → the project row. Users: projects of their organization only,
 *   anything else 404 NOT_FOUND (existence is not revealed). Tokens: their own project only,
 *   anything else 403 CROSS_TENANT.
 * - `organizationIdOf(actor)`, `historyActor(actor)` (`user:<id>` / `token:<id>` for test_case_history).
 *
 * Pages (`pages/**` loaders and actions):
 *
 *   const user = requirePageUser(c, 'user.manage');
 *   const project = await requirePageProject(user, c.req.param('pid'));
 *
 * - `requirePageUser(c, capability?)` → `SessionUser`. The capability is resolved through the same
 *   `CAPABILITY_MIN_ROLE` table as the API routes (src/domain/rbac.ts). Not signed in → 302
 *   `/login?flash=session_expired` (also for actions). Capability not granted → loaders (GET/HEAD) throw HTTPException 403 (pages/_error.tsx),
 *   actions redirect 303 to the same path so its loader shows the 403 page (architecture §8.6).
 * - `requirePageProject(user, projectId)` → project row, or HTTPException 404 (pages/_not-found.tsx).
 *
 * Both rely on middleware/04.session.ts having resolved the session cookie.
 */
import type { ProjectRow } from '@schema';
import { HTTPException } from 'hono/http-exception';
import type { CloudContext } from 'void';
import { ApiError } from '../errors';
import { findProject } from '../projects';
import { authenticateToken, touchTokenLastUsed } from '../tokens';
import type { TokenPrincipal } from '../tokens';
import type { Role } from '../../schemas/enums';
import { bearerTokenOf, presentsBearer } from './bearer';
import type { Capability } from '../../domain/rbac';
import { can, hasRole } from '../../domain/rbac';
import './request-context';
import type { SessionUser } from './sessions';

export type AuthMode = 'session' | 'token';

export interface UserActor {
  kind: 'user';
  user: SessionUser;
}

export interface TokenActor {
  kind: 'token';
  token: TokenPrincipal;
}

export type ApiActor = UserActor | TokenActor;

export interface ApiGuardOptions<M extends AuthMode> {
  auth: ReadonlyArray<M>;
  /** Minimum user role; ignored for tokens (they have no role). */
  role?: Role;
}

export { bearerTokenOf, presentsBearer };

export async function requireApiActor(c: CloudContext, options: ApiGuardOptions<'session'>): Promise<UserActor>;
export async function requireApiActor(c: CloudContext, options: ApiGuardOptions<'token'>): Promise<TokenActor>;
export async function requireApiActor(c: CloudContext, options: ApiGuardOptions<AuthMode>): Promise<ApiActor>;
export async function requireApiActor(c: CloudContext, options: ApiGuardOptions<AuthMode>): Promise<ApiActor> {
  const modes = options.auth;
  if (presentsBearer(c)) {
    const bearer = bearerTokenOf(c);
    const token = bearer === undefined ? undefined : await authenticateToken(bearer);
    if (!token) {
      throw new ApiError('UNAUTHORIZED', 'invalid token');
    }
    if (!modes.includes('token')) {
      throw new ApiError('FORBIDDEN', 'token not allowed for this route');
    }
    await touchTokenLastUsed(token.tokenId);
    return { kind: 'token', token };
  }
  if (!modes.includes('session')) {
    throw new ApiError('UNAUTHORIZED', 'authentication required');
  }
  const user = c.get('currentUser');
  if (!user) {
    throw new ApiError(
      'UNAUTHORIZED',
      c.get('sessionStatus') === 'expired' ? 'session expired' : 'authentication required',
    );
  }
  if (options.role !== undefined && !hasRole(user.role, options.role)) {
    throw new ApiError('FORBIDDEN', 'insufficient role');
  }
  return { kind: 'user', user };
}

export function organizationIdOf(actor: ApiActor): string {
  return actor.kind === 'user' ? actor.user.organizationId : actor.token.organizationId;
}

/** `test_case_history.actor` value of an actor. */
export function historyActor(actor: ApiActor): string {
  return actor.kind === 'user' ? `user:${actor.user.id}` : `token:${actor.token.tokenId}`;
}

export async function resolveProject(actor: ApiActor, projectId: string): Promise<ProjectRow> {
  if (actor.kind === 'token') {
    const project =
      actor.token.projectId === projectId ? await findProject(actor.token.organizationId, projectId) : undefined;
    if (!project) {
      throw new ApiError('CROSS_TENANT', 'project scope mismatch');
    }
    return project;
  }
  const project = await findProject(actor.user.organizationId, projectId);
  if (!project) {
    throw new ApiError('NOT_FOUND', 'not found');
  }
  return project;
}

function redirect(location: string, status: 302 | 303): HTTPException {
  return new HTTPException(status, { res: new Response(null, { status, headers: { location } }) });
}

export function requirePageUser(c: CloudContext, capability?: Capability): SessionUser {
  const user = c.get('currentUser');
  if (!user) {
    throw redirect('/login?flash=session_expired', 302);
  }
  if (capability !== undefined && !can(user.role, capability)) {
    if (c.req.method === 'GET' || c.req.method === 'HEAD') {
      throw new HTTPException(403, { message: 'insufficient role' });
    }
    throw redirect(c.req.path, 303);
  }
  return user;
}

export async function requirePageProject(user: SessionUser, projectId: string): Promise<ProjectRow> {
  const project = await findProject(user.organizationId, projectId);
  if (!project) {
    throw new HTTPException(404, { message: 'not found' });
  }
  return project;
}

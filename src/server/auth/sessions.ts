import { sessions, users } from '@schema';
import { and, db, eq, ne } from 'void/db';
import type { SQL } from 'void/db';
import { now } from '../clock';
import { getConfig, getSigningKeys } from '../config';
import type { Role } from '../../schemas/enums';
import { isRole } from '../../domain/rbac';
import { newSessionId, signSessionId, verifySignedSessionId } from './session-cookie';

/** The signed-in user as the request sees it. Never carries the password hash. */
export interface SessionUser {
  id: string;
  organizationId: string;
  email: string;
  displayName: string;
  role: Role;
  /** Raw id of the sessions row behind this request (logout, "keep this session" on password change). */
  sessionId: string;
}

export type SessionLookup =
  | { status: 'authenticated'; user: SessionUser }
  /** The row existed but had expired; it has been deleted. */
  | { status: 'expired' }
  /** Bad signature, unknown key id, or no such session/user. */
  | { status: 'invalid' };

/**
 * Creates a sessions row for `userId` (a new id on every login: session fixation defence) and
 * returns the signed cookie value. Throws ConfigError without valid signing keys (fail-closed).
 */
export async function createSession(userId: string): Promise<string> {
  const signingKeys = getSigningKeys();
  const sessionId = newSessionId();
  const createdAt = now();
  await db
    .insert(sessions)
    .values({ id: sessionId, userId, createdAt, expiresAt: createdAt + getConfig().sessionTtlMs });
  return signSessionId(sessionId, signingKeys);
}

/**
 * Three-step check of a session cookie value (legacy order): signature → row exists → not expired.
 * An expired row is deleted. Throws ConfigError without valid signing keys (fail-closed).
 */
export async function resolveSession(cookieValue: string): Promise<SessionLookup> {
  const sessionId = await verifySignedSessionId(cookieValue, getSigningKeys());
  if (sessionId === null) {
    return { status: 'invalid' };
  }
  const [row] = await db
    .select({
      expiresAt: sessions.expiresAt,
      id: users.id,
      organizationId: users.organizationId,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, sessionId));
  if (!row || !isRole(row.role)) {
    return { status: 'invalid' };
  }
  if (row.expiresAt <= now()) {
    await deleteSession(sessionId);
    return { status: 'expired' };
  }
  const { expiresAt: _expiresAt, role, ...user } = row;
  return { status: 'authenticated', user: { ...user, role, sessionId } };
}

export async function deleteSession(sessionId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

/**
 * Statement deleting every session of `userId` (for `db.batch`): except `keep` when given, and only
 * when `onlyIf` holds (e.g. PREVIOUS_STATEMENT_CHANGED, to tie it to a guarded update in the batch).
 */
export function deleteUserSessionsStatement(userId: string, options: { keep?: string; onlyIf?: SQL } = {}) {
  return db
    .delete(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        options.keep === undefined ? undefined : ne(sessions.id, options.keep),
        options.onlyIf,
      ),
    );
}

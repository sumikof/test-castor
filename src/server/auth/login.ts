import { users } from '@schema';
import type { UserRow } from '@schema';
import { db, eq } from 'void/db';
import { now } from '../clock';
import { getConfig, getSigningKeys } from '../config';
import { checkLoginAttempt, checkPasswordAttempt, recordLoginFailure, recordPasswordFailure } from '../rate-limit';
import { hashPassword, verifyPassword } from './password';
import { createSession, deleteUserSessionsStatement } from './sessions';
import type { SessionUser } from './sessions';

export type LoginUser = Pick<UserRow, 'id' | 'organizationId' | 'email' | 'displayName' | 'role'>;

export type LoginResult =
  | { ok: true; user: LoginUser; cookieValue: string }
  | { ok: false; reason: 'rate_limited'; retryAfterSec: number }
  | { ok: false; reason: 'invalid' };

/**
 * Password login shared by `POST /api/v1/auth/login` and the login page (feature-inventory E02):
 * rate-limit check (counts nothing) → user lookup by exact email across organizations (B-03) →
 * PBKDF2 verification (a dummy derivation for unknown users) → on failure count the attempt and log
 * `auth_failure`; on success rehash an outdated hash, set `last_login_at` and open a new session.
 * Returns the signed cookie value; the caller sets the cookie.
 */
export async function login(input: { email: string; password: string; ip: string }): Promise<LoginResult> {
  // Fail closed before any work when the signing keys are missing or invalid (B-28).
  getSigningKeys();
  const gate = await checkLoginAttempt(input.email, input.ip);
  if (!gate.allowed) {
    return { ok: false, reason: 'rate_limited', retryAfterSec: gate.retryAfterSec };
  }
  const { pbkdf2Iterations } = getConfig();
  const [user] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const check = await verifyPassword(input.password, user?.passwordHash ?? null, pbkdf2Iterations);
  if (!user || !check.ok) {
    await recordLoginFailure(input.email, input.ip);
    console.warn(JSON.stringify({ event: 'auth_failure', email: input.email, ip: input.ip, at: now() }));
    return { ok: false, reason: 'invalid' };
  }
  const loggedInAt = now();
  await db
    .update(users)
    .set(
      check.needsRehash
        ? {
            passwordHash: await hashPassword(input.password, pbkdf2Iterations),
            updatedAt: loggedInAt,
            lastLoginAt: loggedInAt,
          }
        : { lastLoginAt: loggedInAt },
    )
    .where(eq(users.id, user.id));
  const cookieValue = await createSession(user.id);
  const { id, organizationId, email, displayName, role } = user;
  return { ok: true, user: { id, organizationId, email, displayName, role }, cookieValue };
}

export type PasswordChangeResult = 'changed' | 'invalid_current_password' | { rateLimitedFor: number };

/**
 * Changes the signed-in user's own password (`PATCH /api/v1/auth/password`, profile page): verifies
 * the current password under a per-user rate limit (B-20; failures count, success does not), stores
 * the new hash and ends every other session of the user while keeping the current one.
 */
export async function changeOwnPassword(
  user: SessionUser,
  currentPassword: string,
  newPassword: string,
): Promise<PasswordChangeResult> {
  const gate = await checkPasswordAttempt(user.id);
  if (!gate.allowed) {
    return { rateLimitedFor: gate.retryAfterSec };
  }
  const { pbkdf2Iterations } = getConfig();
  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  const check = row?.passwordHash
    ? await verifyPassword(currentPassword, row.passwordHash, pbkdf2Iterations)
    : undefined;
  if (!check?.ok) {
    await recordPasswordFailure(user.id);
    return 'invalid_current_password';
  }
  const passwordHash = await hashPassword(newPassword, pbkdf2Iterations);
  await db.batch([
    db.update(users).set({ passwordHash, updatedAt: now() }).where(eq(users.id, user.id)),
    deleteUserSessionsStatement(user.id, { keep: user.sessionId }),
  ]);
  return 'changed';
}

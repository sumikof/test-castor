import { users } from '@schema';
import type { UserRow } from '@schema';
import { db, eq } from 'void/db';
import { now } from '../clock';
import { getConfig, getSigningKeys } from '../config';
import { truncateIp } from '../../domain/ip';
import { log } from '../log';
import { hmacSha256 } from './encoding';
import { reserveLoginAttempt, reservePasswordAttempt } from '../rate-limit';
import { hashPassword, verifyPassword } from './password';
import { createSession, deleteUserSessionsStatement } from './sessions';
import type { SessionUser } from './sessions';

/** Domain-separation label: the log pseudonym key is derived from, not equal to, the signing secret. */
const PSEUDONYM_LABEL = 'tms:log-email-pseudonym:v1';

/**
 * Stable pseudonym of a login email for logs (C3-04): first 16 hex chars of
 * HMAC(HMAC(active signing secret, label), lower-cased trimmed email). The same email gives the same
 * value (failures can be correlated) until the active signing key changes; without the secret the
 * value cannot be checked against guessed emails. A password typed into the email field is not
 * readable from it either.
 */
export async function pseudonymizeEmail(email: string): Promise<string> {
  const { keys, activeKeyId } = getSigningKeys();
  const secret = keys.get(activeKeyId) ?? '';
  const subkey = Array.from(await hmacSha256(secret, PSEUDONYM_LABEL), (b) => b.toString(16).padStart(2, '0')).join('');
  const mac = await hmacSha256(subkey, email.trim().toLowerCase());
  return Array.from(mac.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

type LoginUser = Pick<UserRow, 'id' | 'organizationId' | 'email' | 'displayName' | 'role'>;

export type LoginResult =
  | { ok: true; user: LoginUser; cookieValue: string }
  | { ok: false; reason: 'rate_limited'; retryAfterSec: number }
  | { ok: false; reason: 'invalid' };

/**
 * Password login shared by `POST /api/v1/auth/login` and the login page (feature-inventory E02):
 * reserve the attempt in the rate limiters (429 when (email, IP) or the email is over its limit;
 * SEC-02, SEC-04) → user lookup by exact email across organizations (B-03) → PBKDF2 verification (a
 * dummy derivation for unknown users) → on failure the attempt stays counted and `auth_failure` is
 * logged (pseudonymized email, coarsened IP: C3-04); on success the reservation is given back, an outdated hash rehashed, `last_login_at` set
 * and a new session opened.
 * Returns the signed cookie value; the caller sets the cookie.
 */
export async function login(input: { email: string; password: string; ip: string }): Promise<LoginResult> {
  // Fail closed before any work when the signing keys are missing or invalid (B-28).
  getSigningKeys();
  const attempt = await reserveLoginAttempt(input.email, input.ip);
  if (!attempt.allowed) {
    return { ok: false, reason: 'rate_limited', retryAfterSec: attempt.retryAfterSec };
  }
  const { pbkdf2Iterations } = getConfig();
  const [user] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const check = await verifyPassword(input.password, user?.passwordHash ?? null, pbkdf2Iterations);
  if (!user || !check.ok) {
    const fields = {
      email_hash: await pseudonymizeEmail(input.email),
      ip_prefix: truncateIp(input.ip),
      at: now(),
    };
    log(
      'warn',
      'auth_failure',
      // The stored hash cannot be verified on Workers (ADR-0013): an admin must reset the password.
      user && check.unsupported ? { ...fields, user_id: user.id, password_hash_unsupported: true } : fields,
    );
    return { ok: false, reason: 'invalid' };
  }
  await attempt.release();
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
 * the current password under a per-user rate limit (B-20; reserved before the PBKDF2 check and given
 * back on success, so failures count, success does not, and bursts cannot pass: SEC-02), stores
 * the new hash and ends every other session of the user while keeping the current one.
 */
export async function changeOwnPassword(
  user: SessionUser,
  currentPassword: string,
  newPassword: string,
): Promise<PasswordChangeResult> {
  const attempt = await reservePasswordAttempt(user.id);
  if (!attempt.allowed) {
    return { rateLimitedFor: attempt.retryAfterSec };
  }
  const { pbkdf2Iterations } = getConfig();
  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  const check = row?.passwordHash
    ? await verifyPassword(currentPassword, row.passwordHash, pbkdf2Iterations)
    : undefined;
  if (!check?.ok) {
    return 'invalid_current_password';
  }
  await attempt.release();
  const passwordHash = await hashPassword(newPassword, pbkdf2Iterations);
  await db.batch([
    db.update(users).set({ passwordHash, updatedAt: now() }).where(eq(users.id, user.id)),
    deleteUserSessionsStatement(user.id, { keep: user.sessionId }),
  ]);
  return 'changed';
}

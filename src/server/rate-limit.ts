import type { Context } from 'hono';
import { RateLimiter } from '../../durable-objects/rate-limiter';
import type { RateDecision } from '../../durable-objects/rate-limiter';
import { getConfig } from './config';
import { ApiError } from './errors';

/**
 * Rate limits (ADR-0008, feature-inventory §1.1.9), counted in the shared Durable Object
 * (durable-objects/rate-limiter.ts) so every isolate sees the same counters:
 *
 * - login: failed attempts per (email, client IP), LOGIN_RATE_LIMIT_MAX per LOGIN_RATE_LIMIT_WINDOW_MS
 *   (5 / 15 min), plus failed attempts per email from all addresses, LOGIN_RATE_LIMIT_ACCOUNT_MAX in
 *   the same window (20 / 15 min; SEC-04, SC-28: a ceiling against address rotation).
 * - current-password verification on password change: failures per user, LOGIN_RATE_LIMIT_MAX (B-20).
 * - sync: every start/chunk/commit request per API token, SYNC_RATE_LIMIT_MAX per window (120 / min).
 *
 * Password attempts are reserved, not checked (SEC-02): `reserve*` atomically counts the attempt in
 * the DO BEFORE the password is verified and refuses (429) once the limit is reached, so a burst of
 * parallel requests can never get more than `max` passwords evaluated. The caller gives the slot back
 * with `release()` when the password was right, so only failures stay counted (legacy semantics).
 * A request refused by one of several limiters gives back the slots it took from the others.
 *
 * If the Durable Object cannot be reached the request is allowed and the failure logged (fail-open:
 * availability first; PBKDF2 cost still slows down password guessing).
 */

export type { RateDecision };

type Limit = { windowMs: number; max: number };

const ALLOWED: RateDecision = { allowed: true };

function logLimiterFailure(key: string, operation: string, error: unknown, path?: string): void {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'rate_limiter_unavailable',
      operation,
      // The kind of limit only: login keys contain an email address.
      limit: key.slice(0, key.indexOf(':')),
      path,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

/** Counts one call; `counted` is false when the DO was unreachable (fail-open) or refused it. */
async function hit(key: string, limit: Limit, path?: string): Promise<{ decision: RateDecision; counted: boolean }> {
  try {
    const decision = await RateLimiter.get(key).hit(limit.windowMs, limit.max);
    return { decision, counted: decision.allowed };
  } catch (error) {
    logLimiterFailure(key, 'hit', error, path);
    return { decision: ALLOWED, counted: false };
  }
}

async function release(key: string): Promise<void> {
  try {
    await RateLimiter.get(key).release();
  } catch (error) {
    logLimiterFailure(key, 'release', error);
  }
}

/** A reserved password attempt: give it back with `release()` unless the attempt failed. */
export type AttemptReservation =
  | { allowed: true; release: () => Promise<void> }
  | { allowed: false; retryAfterSec: number };

async function reserve(limits: ReadonlyArray<{ key: string; limit: Limit }>): Promise<AttemptReservation> {
  const results = await Promise.all(limits.map(({ key, limit }) => hit(key, limit)));
  const counted = limits.flatMap(({ key }, i) => (results[i]?.counted ? [key] : []));
  const giveBack = () => Promise.all(counted.map(release)).then(() => undefined);
  const denied = results.flatMap(({ decision }) => (decision.allowed ? [] : [decision.retryAfterSec]));
  if (denied.length > 0) {
    await giveBack();
    return { allowed: false, retryAfterSec: Math.max(...denied) };
  }
  return { allowed: true, release: giveBack };
}

/** Client address for per-IP limits: `cf-connecting-ip`, or `'local'` without one (legacy). */
export function clientIp(c: Context): string {
  return c.req.header('cf-connecting-ip') ?? 'local';
}

/** Reserves one login attempt for (email, ip) and for the email alone; see the module comment. */
export function reserveLoginAttempt(email: string, ip: string): Promise<AttemptReservation> {
  const { loginRateLimit, loginAccountRateLimit } = getConfig();
  return reserve([
    { key: `login:${email}:${ip}`, limit: loginRateLimit },
    { key: `login-account:${email}`, limit: loginAccountRateLimit },
  ]);
}

/** Reserves one current-password verification for the user; see the module comment. */
export function reservePasswordAttempt(userId: string): Promise<AttemptReservation> {
  return reserve([{ key: `password:${userId}`, limit: getConfig().loginRateLimit }]);
}

/** 429 RATE_LIMITED with `Retry-After: <seconds>`. */
export function rateLimitedError(retryAfterSec: number, message = 'too many attempts'): ApiError {
  return new ApiError('RATE_LIMITED', message, undefined, {
    headers: { 'Retry-After': String(retryAfterSec) },
  });
}

/**
 * Counts one sync request (start/chunk/commit) of an API token; throws 429 RATE_LIMITED "too many sync
 * requests" (the legacy message) with `Retry-After` beyond SYNC_RATE_LIMIT_MAX per window. Call it
 * right after authentication, before resolving the project (legacy: requests that end in CROSS_TENANT
 * count too, B-06).
 */
export async function consumeSyncRateLimit(c: Context, apiTokenId: string): Promise<void> {
  const { decision } = await hit(`sync:${apiTokenId}`, getConfig().syncRateLimit, c.req.path);
  if (!decision.allowed) {
    throw rateLimitedError(decision.retryAfterSec, 'too many sync requests');
  }
}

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
 *   (5 / 15 min). Only failures count; the check before an attempt counts nothing.
 * - current-password verification on password change: failures per user, same limits (B-20 fix).
 * - sync: every start/chunk/commit request per API token, SYNC_RATE_LIMIT_MAX per window (120 / min).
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

async function call(key: string, operation: 'check' | 'hit', limit: Limit, path?: string): Promise<RateDecision> {
  try {
    const stub = RateLimiter.get(key);
    return await (operation === 'check' ? stub.check(limit.windowMs, limit.max) : stub.hit(limit.windowMs, limit.max));
  } catch (error) {
    logLimiterFailure(key, operation, error, path);
    return ALLOWED;
  }
}

/** Client address for per-IP limits: `cf-connecting-ip`, or `'local'` without one (legacy). */
export function clientIp(c: Context): string {
  return c.req.header('cf-connecting-ip') ?? 'local';
}

function loginKey(email: string, ip: string): string {
  return `login:${email}:${ip}`;
}

function passwordKey(userId: string): string {
  return `password:${userId}`;
}

/** May (email, ip) attempt a login now? Counts nothing. */
export function checkLoginAttempt(email: string, ip: string): Promise<RateDecision> {
  return call(loginKey(email, ip), 'check', getConfig().loginRateLimit);
}

export async function recordLoginFailure(email: string, ip: string): Promise<void> {
  await call(loginKey(email, ip), 'hit', getConfig().loginRateLimit);
}

/** May this user try to verify their current password now? Counts nothing. */
export function checkPasswordAttempt(userId: string): Promise<RateDecision> {
  return call(passwordKey(userId), 'check', getConfig().loginRateLimit);
}

export async function recordPasswordFailure(userId: string): Promise<void> {
  await call(passwordKey(userId), 'hit', getConfig().loginRateLimit);
}

/** 429 RATE_LIMITED with `Retry-After: <seconds>`. */
export function rateLimitedError(retryAfterSec: number): ApiError {
  return new ApiError('RATE_LIMITED', 'too many attempts', undefined, {
    headers: { 'Retry-After': String(retryAfterSec) },
  });
}

/**
 * Counts one sync request (start/chunk/commit) of an API token; throws 429 RATE_LIMITED with
 * `Retry-After` beyond SYNC_RATE_LIMIT_MAX per window. Call it right after authentication, before
 * resolving the project (legacy: requests that end in CROSS_TENANT count too, B-06).
 */
export async function consumeSyncRateLimit(c: Context, apiTokenId: string): Promise<void> {
  const decision = await call(`sync:${apiTokenId}`, 'hit', getConfig().syncRateLimit, c.req.path);
  if (!decision.allowed) {
    throw rateLimitedError(decision.retryAfterSec);
  }
}

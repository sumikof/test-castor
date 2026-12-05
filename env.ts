import { defineEnv, string } from 'void/env';
import { z } from 'zod';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Positive number with a fallback, matching the legacy `parsePositiveInt`: unset, empty,
 * non-numeric, non-finite and <= 0 values all fall back to the default instead of failing
 * Worker startup. Non-integers (e.g. "1.5") are accepted, as before.
 */
const positiveNumber = (fallback: number) => z.coerce.number().positive().catch(fallback);

/**
 * Integer in 1..max; anything else falls back to max. Only for PBKDF2_ITERATIONS: the Workers runtime
 * rejects PBKDF2 above 100,000 iterations (ADR-0013). Kept as a literal here (env.ts imports nothing
 * from src/); tests/unit/config.test.ts checks it equals PBKDF2_MAX_ITERATIONS.
 */
const cappedInteger = (max: number) => z.coerce.number().int().positive().max(max).catch(max);

/** The schema object itself, exported for unit tests of the fallback rules. */
export const envSchema = {
  // JSON object {"<keyId>":"<secret>"}. Required at runtime for session operations only and
  // validated lazily by src/server/config.ts. Declared optional because of a Void 1.13 dev bug:
  // a required key that also has a value in .env crashes `vite dev`
  // ("Worker var X conflicts with a Cloudflare binding of the same name").
  SESSION_SIGNING_KEYS: string().optional(),
  // Required when SESSION_SIGNING_KEYS holds more than one key.
  SESSION_ACTIVE_KEY_ID: string().optional(),
  // One-time initial setup secret (C3-01, ADR-0012): `/setup` and POST /api/v1/setup refuse unless
  // the request presents this value. Optional here for the same Void 1.13 dev bug; fail-closed at
  // runtime (src/server/config.ts `getSetupToken`): unset or shorter than 32 bytes = setup refused.
  SETUP_TOKEN: string().optional(),
  SESSION_TTL_MS: positiveNumber(7 * DAY_MS),
  PBKDF2_ITERATIONS: cappedInteger(100_000),
  LOGIN_RATE_LIMIT_WINDOW_MS: positiveNumber(900_000),
  LOGIN_RATE_LIMIT_MAX: positiveNumber(5),
  // Failed logins per email from all addresses together, same window (SEC-04, SC-28).
  LOGIN_RATE_LIMIT_ACCOUNT_MAX: positiveNumber(20),
  SYNC_RATE_LIMIT_WINDOW_MS: positiveNumber(60_000),
  SYNC_RATE_LIMIT_MAX: positiveNumber(120),
  OBSERVATION_RETENTION_MS: positiveNumber(90 * DAY_MS),
  IDENTITY_TTL_MS: positiveNumber(90 * DAY_MS),
  SYNC_COMMIT_WINDOW_LIMIT: positiveNumber(500),
};

export default defineEnv(envSchema);

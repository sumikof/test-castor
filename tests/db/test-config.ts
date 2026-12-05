// AppConfig for DB tests of auth code: `void/env` is not available outside the Workers runtime, and
// fast PBKDF2 keeps password hashing cheap. Use from a `vi.mock('../../src/server/config', …)` factory.
import type { AppConfig } from '../../src/server/config';

export const TEST_CONFIG: AppConfig = {
  sessionTtlMs: 60_000,
  pbkdf2Iterations: 1000,
  loginRateLimit: { windowMs: 900_000, max: 5 },
  loginAccountRateLimit: { windowMs: 900_000, max: 20 },
  syncRateLimit: { windowMs: 60_000, max: 120 },
  observationRetentionMs: 90 * 24 * 60 * 60 * 1000,
  identityTtlMs: 90 * 24 * 60 * 60 * 1000,
  commitWindowLimit: 500,
};

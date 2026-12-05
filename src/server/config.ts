import { env } from 'void/env';

/** Misconfiguration detected at runtime. Surfaces as a 500 (INTERNAL envelope on /api). */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export interface SigningKeys {
  /** keyId → secret. Every key verifies cookies; only `activeKeyId` signs new ones. */
  keys: ReadonlyMap<string, string>;
  activeKeyId: string;
}

export interface AppConfig {
  sessionTtlMs: number;
  pbkdf2Iterations: number;
  /** Failed logins per (email, client IP). */
  loginRateLimit: { windowMs: number; max: number };
  /** Failed logins per email across all client IPs (SEC-04, SC-28); same window as loginRateLimit. */
  loginAccountRateLimit: { windowMs: number; max: number };
  syncRateLimit: { windowMs: number; max: number };
  observationRetentionMs: number;
  identityTtlMs: number;
  /** Window size of one sync commit step (rows per call); 202 + resume beyond it. */
  commitWindowLimit: number;
}

/**
 * Numeric settings. Defaults and the "invalid → default" rule live in env.ts, so reading them never
 * fails. Signing keys are deliberately not part of this: see `getSigningKeys()`.
 */
export function getConfig(): AppConfig {
  return {
    sessionTtlMs: env.SESSION_TTL_MS,
    pbkdf2Iterations: env.PBKDF2_ITERATIONS,
    loginRateLimit: { windowMs: env.LOGIN_RATE_LIMIT_WINDOW_MS, max: env.LOGIN_RATE_LIMIT_MAX },
    loginAccountRateLimit: { windowMs: env.LOGIN_RATE_LIMIT_WINDOW_MS, max: env.LOGIN_RATE_LIMIT_ACCOUNT_MAX },
    syncRateLimit: { windowMs: env.SYNC_RATE_LIMIT_WINDOW_MS, max: env.SYNC_RATE_LIMIT_MAX },
    observationRetentionMs: env.OBSERVATION_RETENTION_MS,
    identityTtlMs: env.IDENTITY_TTL_MS,
    commitWindowLimit: env.SYNC_COMMIT_WINDOW_LIMIT,
  };
}

/**
 * Purely numeric key ids ("1", "42") are rejected: JS enumerates integer-like keys in ascending
 * numeric order instead of declaration order, which silently breaks key-rotation intent.
 */
const NUMERIC_KEY_ID_RE = /^\d+$/;

/** Minimum secret length in UTF-8 bytes: 256 bits, the HMAC-SHA256 key size (SEC-07). */
const MIN_SIGNING_SECRET_BYTES = 32;

/**
 * Parses SESSION_SIGNING_KEYS (JSON `{"keyId":"secret"}`) and SESSION_ACTIVE_KEY_ID.
 *
 * Fail-closed: a missing or invalid value throws ConfigError (there is no insecure development
 * fallback any more; compose.yaml supplies a dev key). Rules carried over from the legacy loader:
 * - the value must be a JSON object with at least one key, every secret a non-empty string;
 * - every secret must be at least 32 bytes (UTF-8), so a weak key fails closed like a missing one
 *   (SEC-07; generate one with `openssl rand -base64 32`);
 * - key ids must not be purely numeric;
 * - SESSION_ACTIVE_KEY_ID, when set, must be an own key of the object;
 * - with more than one key, SESSION_ACTIVE_KEY_ID is required.
 *
 * Rotation: keep the old key in the object and point SESSION_ACTIVE_KEY_ID at the new one.
 */
export function parseSigningKeys(raw: string | undefined, explicitActiveKeyId: string | undefined): SigningKeys {
  if (raw === undefined || raw.trim() === '') {
    throw new ConfigError('SESSION_SIGNING_KEYS is not set');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConfigError('SESSION_SIGNING_KEYS must be a JSON object of the form {"keyId":"secret"}');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ConfigError('SESSION_SIGNING_KEYS must be a JSON object of the form {"keyId":"secret"}');
  }
  // A Map: key ids such as "__proto__" or "toString" (from JSON or from a cookie) can never resolve
  // to Object.prototype members.
  const keys = new Map<string, string>();
  for (const [keyId, secret] of Object.entries(parsed)) {
    if (typeof secret !== 'string' || secret === '') {
      throw new ConfigError(`SESSION_SIGNING_KEYS["${keyId}"] must be a non-empty string secret`);
    }
    if (new TextEncoder().encode(secret).length < MIN_SIGNING_SECRET_BYTES) {
      throw new ConfigError(
        `SESSION_SIGNING_KEYS["${keyId}"] must be at least ${MIN_SIGNING_SECRET_BYTES} bytes ` +
          '(generate one with `openssl rand -base64 32`)',
      );
    }
    if (NUMERIC_KEY_ID_RE.test(keyId)) {
      throw new ConfigError(
        `SESSION_SIGNING_KEYS key id "${keyId}" must not be purely numeric (integer-like keys are enumerated ` +
          'in numeric order, not declaration order)',
      );
    }
    keys.set(keyId, secret);
  }
  if (keys.size === 0) {
    throw new ConfigError('SESSION_SIGNING_KEYS must contain at least one key');
  }

  if (explicitActiveKeyId !== undefined && explicitActiveKeyId !== '') {
    if (!keys.has(explicitActiveKeyId)) {
      throw new ConfigError(`SESSION_ACTIVE_KEY_ID "${explicitActiveKeyId}" is not a key of SESSION_SIGNING_KEYS`);
    }
    return { keys, activeKeyId: explicitActiveKeyId };
  }
  const [onlyKeyId] = keys.keys();
  if (keys.size > 1 || onlyKeyId === undefined) {
    throw new ConfigError('SESSION_ACTIVE_KEY_ID must be set when multiple signing keys are configured');
  }
  return { keys, activeKeyId: onlyKeyId };
}

let cachedSigningKeys: { raw: string | undefined; active: string | undefined; value: SigningKeys } | undefined;

/**
 * Signing keys for session operations, parsed on first use and cached per isolate (re-parsed if the
 * raw values change). Only code that signs or verifies a session cookie calls this, so a missing key
 * breaks sessions (fail-closed) but never health checks, crons or bearer-token API calls.
 */
export function getSigningKeys(): SigningKeys {
  const raw = env.SESSION_SIGNING_KEYS;
  const active = env.SESSION_ACTIVE_KEY_ID;
  if (cachedSigningKeys === undefined || cachedSigningKeys.raw !== raw || cachedSigningKeys.active !== active) {
    cachedSigningKeys = { raw, active, value: parseSigningKeys(raw, active) };
  }
  return cachedSigningKeys.value;
}

/** Minimum SETUP_TOKEN length in UTF-8 bytes; shorter values count as unset (fail-closed, C3-01). */
const MIN_SETUP_TOKEN_BYTES = 32;

/**
 * The initial-setup secret (SETUP_TOKEN), or null when setup must be refused: unset, blank or
 * shorter than 32 bytes. There is no development fallback: compose.yaml, the regression runner and
 * the security probe supply their own value (ADR-0012).
 */
export function getSetupToken(): string | null {
  const raw = env.SETUP_TOKEN;
  if (raw === undefined || new TextEncoder().encode(raw.trim()).length < MIN_SETUP_TOKEN_BYTES) {
    return null;
  }
  return raw.trim();
}

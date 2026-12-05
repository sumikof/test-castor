import { constantTimeEqual, fromBase64, toBase64NoPad } from './encoding';

/**
 * Password hashing, byte-compatible with the legacy implementation (feature-inventory §3.12):
 *
 *   $pbkdf2-sha256$i=<iterations>$<salt>$<hash>
 *
 * PBKDF2-HMAC-SHA256, 16-byte random salt, 32-byte derived key, both in standard base64 without
 * padding. Verification never throws and always spends one full derivation, also for a missing user
 * or a malformed hash, so response time does not reveal whether an email exists.
 */

const ALGORITHM_ID = 'pbkdf2-sha256';
const PHC_PREFIX = `$${ALGORITHM_ID}$`;
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const ITERATIONS_RE = /^i=(\d+)$/;
/** Salt of the timing-equalising dummy derivation; its value is irrelevant (the result is discarded). */
const DUMMY_SALT = new Uint8Array(SALT_BYTES);

export interface PasswordCheck {
  ok: boolean;
  /** Only meaningful when `ok`: the stored hash uses fewer iterations than configured. */
  needsRehash: boolean;
}

interface ParsedPhc {
  iterations: number;
  salt: Uint8Array<ArrayBuffer>;
  hash: Uint8Array<ArrayBuffer>;
}

async function derive(plain: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(plain), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    HASH_BYTES * 8,
  );
  return new Uint8Array(bits);
}

/** Parses a PHC string; unknown formats and corrupt values give null. */
export function parsePhc(phc: string): ParsedPhc | null {
  if (!phc.startsWith(PHC_PREFIX)) {
    return null;
  }
  const parts = phc.split('$');
  if (parts.length !== 5) {
    return null;
  }
  const [, algorithm, iterationsField, saltB64, hashB64] = parts;
  if (algorithm !== ALGORITHM_ID || !iterationsField || !saltB64 || !hashB64) {
    return null;
  }
  const iterationsMatch = ITERATIONS_RE.exec(iterationsField);
  const iterations = Number(iterationsMatch?.[1]);
  if (!Number.isSafeInteger(iterations) || iterations <= 0) {
    return null;
  }
  const salt = fromBase64(saltB64);
  const hash = fromBase64(hashB64);
  if (!salt || !hash) {
    return null;
  }
  return { iterations, salt, hash };
}

/** New PHC hash with a fresh random salt. */
export async function hashPassword(plain: string, iterations: number): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(plain, salt, iterations);
  return `${PHC_PREFIX}i=${iterations}$${toBase64NoPad(salt)}$${toBase64NoPad(hash)}`;
}

/**
 * Checks `plain` against a stored PHC hash. `phc === null` (unknown user or no password set),
 * unknown formats and corrupt hashes derive once with `configuredIterations` and fail.
 * Rehash is only ever upwards: a hash with more iterations than configured stays as it is.
 */
export async function verifyPassword(
  plain: string,
  phc: string | null,
  configuredIterations: number,
): Promise<PasswordCheck> {
  const parsed = phc === null ? null : parsePhc(phc);
  if (!parsed) {
    await derive(plain, DUMMY_SALT, configuredIterations);
    return { ok: false, needsRehash: false };
  }
  const computed = await derive(plain, parsed.salt, parsed.iterations);
  const ok = constantTimeEqual(computed, parsed.hash);
  return { ok, needsRehash: ok && parsed.iterations < configuredIterations };
}

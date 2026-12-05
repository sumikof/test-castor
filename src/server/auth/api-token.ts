import { randomBase64Url, toHex } from './encoding';

/**
 * API (satellite) tokens, compatible with the legacy format (feature-inventory §3.14):
 * plaintext `tms_<base64url(32 random bytes)>`, stored as the unsalted lowercase hex SHA-256 of
 * the plaintext (B-29 KEEP: high-entropy secrets, existing hashes must keep working).
 */

const API_TOKEN_PREFIX = 'tms_';
const API_TOKEN_BYTES = 32;

export function newApiToken(): string {
  return `${API_TOKEN_PREFIX}${randomBase64Url(API_TOKEN_BYTES)}`;
}

export async function hashApiToken(plaintext: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(plaintext));
  return toHex(new Uint8Array(digest));
}

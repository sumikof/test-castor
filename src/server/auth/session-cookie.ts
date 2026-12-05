import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { SigningKeys } from '../config';
import { constantTimeEqual, fromBase64Url, randomBase64Url, toBase64Url } from './encoding';

/**
 * The signed session cookie, byte-compatible with the legacy implementation
 * (feature-inventory §3.13): `session=<keyId>.<sessionId>.<base64url(HMAC-SHA256(secret, sessionId))>`.
 * The sessions table stores the raw session id. New cookies are signed with the active key; every
 * configured key verifies (rotation: keep the old key, switch SESSION_ACTIVE_KEY_ID).
 */

export const SESSION_COOKIE_NAME = 'session';

/**
 * Legacy attributes: HttpOnly, Secure, SameSite=Lax, Path=/ and no Max-Age/Expires (a browser
 * session cookie; the server-side lifetime is `sessions.expires_at`).
 */
const SESSION_COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: 'Lax', path: '/' } as const;

const SESSION_ID_BYTES = 32;

/** 32 random bytes, base64url: the primary key of a sessions row. Never contains '.'. */
export function newSessionId(): string {
  return randomBase64Url(SESSION_ID_BYTES);
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

/** `<activeKeyId>.<sessionId>.<sig>`. */
export async function signSessionId(sessionId: string, signingKeys: SigningKeys): Promise<string> {
  const secret = signingKeys.keys.get(signingKeys.activeKeyId);
  if (secret === undefined) {
    throw new Error(`active signing key "${signingKeys.activeKeyId}" is not configured`);
  }
  return `${signingKeys.activeKeyId}.${sessionId}.${toBase64Url(await hmacSha256(secret, sessionId))}`;
}

/**
 * The session id of a correctly signed cookie value, otherwise null (wrong shape, unknown key id,
 * bad signature). Key ids are looked up in a Map, so attacker-chosen ids such as `__proto__` can
 * never resolve to an inherited object used as an HMAC secret.
 */
export async function verifySignedSessionId(value: string, signingKeys: SigningKeys): Promise<string | null> {
  const parts = value.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [keyId, sessionId, signature] = parts;
  if (!keyId || !sessionId || !signature) {
    return null;
  }
  const secret = signingKeys.keys.get(keyId);
  if (secret === undefined) {
    return null;
  }
  const received = fromBase64Url(signature);
  if (!received) {
    return null;
  }
  return constantTimeEqual(await hmacSha256(secret, sessionId), received) ? sessionId : null;
}

export function readSessionCookie(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE_NAME);
}

export function setSessionCookie(c: Context, signedValue: string): void {
  setCookie(c, SESSION_COOKIE_NAME, signedValue, SESSION_COOKIE_OPTIONS);
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE_NAME, SESSION_COOKIE_OPTIONS);
}

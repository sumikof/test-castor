// src/server/auth/{password,session-cookie,api-token}.ts against vectors produced by the legacy
// implementation (src/auth/*.ts at 845a083): existing hashes, cookies and tokens must keep working.
import { createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SigningKeys } from '../../src/server/config';
import { hashApiToken, newApiToken } from '../../src/server/auth/api-token';
import { hashPassword, parsePhc, PBKDF2_MAX_ITERATIONS, verifyPassword } from '../../src/server/auth/password';
import { newSessionId, signSessionId, verifySignedSessionId } from '../../src/server/auth/session-cookie';

const LEGACY_PHC_1000 = '$pbkdf2-sha256$i=1000$Edb9j+pz/btja+FyMsdqkg$gy7UtnqM96T/lZ1bshq97VqnugxBsgICqei9JWjX2l0';
const LEGACY_PHC_UNICODE = '$pbkdf2-sha256$i=2000$OkJBOovcNPehSQak6kNq1g$Rq4EFCt52CfigODN9SX2LUGhZ6jQlR+zrLu8jaMyNVg';
const SESSION_ID = 'Zm9vYmFyLXNlc3Npb24taWQtMDEyMzQ1Njc4OWFiY2RlZg';
const LEGACY_COOKIE_OLD = `old.${SESSION_ID}.K-NS7iHLxVzLkgtNS1U36vJx2U1Dyan7zOX3hE7llS8`;
const LEGACY_COOKIE_CUR = `cur.${SESSION_ID}.Jdv6qK4aeGl1R4zazJQf9s5oTb0gxYQSbpVpQoH-yOE`;

function keys(entries: Record<string, string>, activeKeyId: string): SigningKeys {
  return { keys: new Map(Object.entries(entries)), activeKeyId };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('password (PBKDF2-SHA256 PHC)', () => {
  it('verifies hashes produced by the legacy implementation', async () => {
    expect(await verifyPassword('correct horse battery staple', LEGACY_PHC_1000, 1000)).toEqual({
      ok: true,
      needsRehash: false,
      unsupported: false,
    });
    expect(await verifyPassword('パスワード-ünïcødé', LEGACY_PHC_UNICODE, 2000)).toEqual({
      ok: true,
      needsRehash: false,
      unsupported: false,
    });
    expect(await verifyPassword('wrong', LEGACY_PHC_1000, 1000)).toEqual({
      ok: false,
      needsRehash: false,
      unsupported: false,
    });
  });

  it('produces $pbkdf2-sha256$i=N$salt$hash with a 16-byte salt and 32-byte key (unpadded base64)', async () => {
    const phc = await hashPassword('s3cret-pass', 1500);
    expect(phc).toMatch(/^\$pbkdf2-sha256\$i=1500\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    const parsed = parsePhc(phc)!;
    const expected = pbkdf2Sync('s3cret-pass', parsed.salt, 1500, 32, 'sha256');
    expect(parsed.hash).toEqual(new Uint8Array(expected));
    expect(await hashPassword('s3cret-pass', 1500)).not.toBe(phc);
  });

  it('asks for a rehash only when the stored iteration count is below the configured one', async () => {
    expect(await verifyPassword('correct horse battery staple', LEGACY_PHC_1000, 2000)).toEqual({
      ok: true,
      needsRehash: true,
      unsupported: false,
    });
    expect(await verifyPassword('correct horse battery staple', LEGACY_PHC_1000, 500)).toEqual({
      ok: true,
      needsRehash: false,
      unsupported: false,
    });
    expect(await verifyPassword('wrong', LEGACY_PHC_1000, 2000)).toEqual({
      ok: false,
      needsRehash: false,
      unsupported: false,
    });
  });

  it('missing or malformed hashes fail without throwing and still spend one derivation', async () => {
    const derive = vi.spyOn(crypto.subtle, 'deriveBits');
    for (const phc of [
      null,
      '',
      'plaintext',
      '$bcrypt$i=1000$abc$def',
      '$pbkdf2-sha256$i=0$Edb9j+pz/btja+FyMsdqkg$gy7UtnqM96T',
      '$pbkdf2-sha256$i=x$Edb9j+pz/btja+FyMsdqkg$gy7UtnqM96T',
      '$pbkdf2-sha256$i=1000$!!!$gy7UtnqM96T',
      '$pbkdf2-sha256$i=1000$Edb9j+pz/btja+FyMsdqkg',
    ]) {
      derive.mockClear();
      expect(await verifyPassword('anything', phc, 1000)).toEqual({
        ok: false,
        needsRehash: false,
        unsupported: false,
      });
      expect(derive).toHaveBeenCalledTimes(1);
    }
  });

  it('refuses iteration counts the Workers runtime rejects (above 100,000; ADR-0013)', async () => {
    expect(PBKDF2_MAX_ITERATIONS).toBe(100_000);
    await expect(hashPassword('s3cret-pass', 100_001)).rejects.toThrow(RangeError);
    await expect(hashPassword('s3cret-pass', 600_000)).rejects.toThrow(RangeError);
    expect(await hashPassword('s3cret-pass', 100_000)).toMatch(/^\$pbkdf2-sha256\$i=100000\$/);
  });

  it('a well-formed hash above the ceiling fails as unsupported without throwing, after one derivation', async () => {
    const derive = vi.spyOn(crypto.subtle, 'deriveBits');
    derive.mockClear();
    // The legacy default (600,000 iterations): only the iteration count matters here.
    const legacy600k = LEGACY_PHC_1000.replace('$i=1000$', '$i=600000$');
    expect(await verifyPassword('correct horse battery staple', legacy600k, 1000)).toEqual({
      ok: false,
      needsRehash: false,
      unsupported: true,
    });
    expect(derive).toHaveBeenCalledTimes(1);
    expect(derive.mock.calls[0]?.[0]).toMatchObject({ iterations: 1000 });
  });
});

describe('session cookie signing (<keyId>.<sessionId>.<sig>)', () => {
  const rotated = keys({ old: 'old-secret', cur: 'current-secret' }, 'cur');

  it('signs exactly like the legacy implementation', async () => {
    expect(await signSessionId(SESSION_ID, rotated)).toBe(LEGACY_COOKIE_CUR);
    const expectedSig = createHmac('sha256', 'current-secret').update(SESSION_ID).digest('base64url');
    expect(LEGACY_COOKIE_CUR.endsWith(`.${expectedSig}`)).toBe(true);
  });

  it('verifies cookies of every configured key (rotation) and rejects removed keys', async () => {
    expect(await verifySignedSessionId(LEGACY_COOKIE_OLD, rotated)).toBe(SESSION_ID);
    expect(await verifySignedSessionId(LEGACY_COOKIE_CUR, rotated)).toBe(SESSION_ID);
    expect(await verifySignedSessionId(LEGACY_COOKIE_OLD, keys({ cur: 'current-secret' }, 'cur'))).toBeNull();
  });

  it('rejects tampered signatures, foreign secrets and malformed values', async () => {
    const tampered =
      LEGACY_COOKIE_CUR.slice(0, -5) + (LEGACY_COOKIE_CUR.at(-5) === 'A' ? 'B' : 'A') + LEGACY_COOKIE_CUR.slice(-4);
    expect(await verifySignedSessionId(tampered, rotated)).toBeNull();
    expect(await verifySignedSessionId(LEGACY_COOKIE_CUR, keys({ cur: 'another-secret' }, 'cur'))).toBeNull();
    for (const value of [
      '',
      'garbage',
      'a.b',
      'a.b.c.d',
      `.${SESSION_ID}.sig`,
      `cur..sig`,
      `cur.${SESSION_ID}.`,
      `cur.${SESSION_ID}.@@@`,
    ]) {
      expect(await verifySignedSessionId(value, rotated)).toBeNull();
    }
  });

  it('prototype pollution: key ids such as __proto__ never resolve to an inherited secret', async () => {
    // What a forged cookie would be signed with if `keys[keyId]` reached Object.prototype.
    const forgedSig = createHmac('sha256', '[object Object]').update(SESSION_ID).digest('base64url');
    const nativeSig = createHmac('sha256', String(Object.prototype.toString)).update(SESSION_ID).digest('base64url');
    for (const keyId of ['__proto__', 'constructor', 'prototype', 'hasOwnProperty']) {
      expect(await verifySignedSessionId(`${keyId}.${SESSION_ID}.${forgedSig}`, rotated)).toBeNull();
    }
    expect(await verifySignedSessionId(`toString.${SESSION_ID}.${nativeSig}`, rotated)).toBeNull();
  });

  it('new session ids are 32 random bytes in base64url (never containing ".")', () => {
    const id = newSessionId();
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newSessionId()).not.toBe(id);
  });
});

describe('API tokens', () => {
  it('stores the unsalted lowercase hex SHA-256 of the plaintext (legacy hash)', async () => {
    expect(await hashApiToken('tms_legacy-vector-token')).toBe(
      '7a24707e33344fcb0d5c8352545779698446d35fa934343756fd944da4c20188',
    );
    const token = newApiToken();
    expect(await hashApiToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
  });

  it('issues tms_ + base64url(32 random bytes)', () => {
    const token = newApiToken();
    expect(token).toMatch(/^tms_[A-Za-z0-9_-]{43}$/);
    expect(newApiToken()).not.toBe(token);
  });
});

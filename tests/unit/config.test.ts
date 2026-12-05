import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { envSchema } from '../../env';
import { ConfigError, getConfig, getSetupToken, getSigningKeys, parseSigningKeys } from '../../src/server/config';
import { PBKDF2_MAX_ITERATIONS } from '../../src/server/auth/password';

const runtimeEnv = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));

vi.mock('void/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('void/env')>()),
  env: new Proxy({}, { get: (_target, key: string) => runtimeEnv.values[key] }),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
/** Signing secrets must be at least 32 bytes (SEC-07). */
const SECRET1 = 'secret-one-0123456789abcdef0123456789';
const SECRET2 = 'secret-two-0123456789abcdef0123456789';

function validate(key: keyof typeof envSchema, raw: string | undefined): unknown {
  const result = envSchema[key]['~standard'].validate(raw);
  if (result instanceof Promise) {
    throw new Error('unexpected async validation');
  }
  if (result.issues) {
    throw new Error(`invalid: ${JSON.stringify(result.issues)}`);
  }
  return result.value;
}

describe('env.ts numeric settings (legacy parsePositiveInt semantics)', () => {
  it('unset → legacy defaults', () => {
    expect(validate('SESSION_TTL_MS', undefined)).toBe(7 * DAY_MS);
    expect(validate('PBKDF2_ITERATIONS', undefined)).toBe(100_000);
    expect(validate('LOGIN_RATE_LIMIT_WINDOW_MS', undefined)).toBe(900_000);
    expect(validate('LOGIN_RATE_LIMIT_MAX', undefined)).toBe(5);
    expect(validate('LOGIN_RATE_LIMIT_ACCOUNT_MAX', undefined)).toBe(20);
    expect(validate('SYNC_RATE_LIMIT_WINDOW_MS', undefined)).toBe(60_000);
    expect(validate('SYNC_RATE_LIMIT_MAX', undefined)).toBe(120);
    expect(validate('OBSERVATION_RETENTION_MS', undefined)).toBe(90 * DAY_MS);
    expect(validate('IDENTITY_TTL_MS', undefined)).toBe(90 * DAY_MS);
    expect(validate('SYNC_COMMIT_WINDOW_LIMIT', undefined)).toBe(500);
  });

  it('positive numeric strings override, non-integers included', () => {
    expect(validate('SESSION_TTL_MS', '12345')).toBe(12_345);
    expect(validate('SYNC_COMMIT_WINDOW_LIMIT', '7')).toBe(7);
    expect(validate('LOGIN_RATE_LIMIT_MAX', '1.5')).toBe(1.5);
  });

  it('non-numeric, empty, infinite, zero and negative values fall back instead of failing', () => {
    expect(validate('SESSION_TTL_MS', 'not-a-number')).toBe(7 * DAY_MS);
    expect(validate('SESSION_TTL_MS', '')).toBe(7 * DAY_MS);
    expect(validate('SESSION_TTL_MS', 'Infinity')).toBe(7 * DAY_MS);
    expect(validate('SESSION_TTL_MS', '0')).toBe(7 * DAY_MS);
    expect(validate('PBKDF2_ITERATIONS', '-5')).toBe(100_000);
  });

  it('PBKDF2_ITERATIONS stays an integer within the Workers ceiling of 100,000 (ADR-0013)', () => {
    expect(validate('PBKDF2_ITERATIONS', '50000')).toBe(50_000);
    expect(validate('PBKDF2_ITERATIONS', '100000')).toBe(100_000);
    expect(validate('PBKDF2_ITERATIONS', '100001')).toBe(100_000);
    expect(validate('PBKDF2_ITERATIONS', '600000')).toBe(100_000);
    expect(validate('PBKDF2_ITERATIONS', '1.5')).toBe(100_000);
    expect(validate('PBKDF2_ITERATIONS', undefined)).toBe(PBKDF2_MAX_ITERATIONS);
  });

  it('signing key variables are optional strings', () => {
    expect(validate('SESSION_SIGNING_KEYS', undefined)).toBeUndefined();
    expect(validate('SESSION_ACTIVE_KEY_ID', 'k1')).toBe('k1');
  });
});

describe('parseSigningKeys', () => {
  it('single key → that key is active', () => {
    expect(parseSigningKeys(`{"k1":"${SECRET1}"}`, undefined)).toEqual({
      keys: new Map([['k1', SECRET1]]),
      activeKeyId: 'k1',
    });
  });

  it('several keys → SESSION_ACTIVE_KEY_ID selects the signing key, all keys stay for verification', () => {
    const parsed = parseSigningKeys(`{"k1":"${SECRET1}","k2":"${SECRET2}"}`, 'k2');
    expect(parsed.activeKeyId).toBe('k2');
    expect([...parsed.keys]).toEqual([
      ['k1', SECRET1],
      ['k2', SECRET2],
    ]);
  });

  it('fails closed when unset or blank (no insecure development fallback)', () => {
    expect(() => parseSigningKeys(undefined, undefined)).toThrow(ConfigError);
    expect(() => parseSigningKeys('  ', undefined)).toThrow('SESSION_SIGNING_KEYS is not set');
  });

  it('rejects an active key id that is not a key', () => {
    expect(() => parseSigningKeys(`{"k1":"${SECRET1}","k2":"${SECRET2}"}`, 'k9')).toThrow('SESSION_ACTIVE_KEY_ID');
  });

  it('rejects inherited property names as active key id', () => {
    expect(() => parseSigningKeys(`{"k1":"${SECRET1}"}`, 'toString')).toThrow(ConfigError);
    expect(() => parseSigningKeys(`{"k1":"${SECRET1}"}`, '__proto__')).toThrow(ConfigError);
  });

  it('requires SESSION_ACTIVE_KEY_ID with several keys', () => {
    expect(() => parseSigningKeys(`{"k1":"${SECRET1}","k2":"${SECRET2}"}`, undefined)).toThrow(
      'SESSION_ACTIVE_KEY_ID must be set when multiple signing keys are configured',
    );
  });

  it('rejects purely numeric key ids, with or without an explicit active key', () => {
    expect(() => parseSigningKeys(`{"1":"${SECRET1}"}`, undefined)).toThrow(/numeric/);
    expect(() => parseSigningKeys(`{"k1":"${SECRET1}","2":"${SECRET2}"}`, 'k1')).toThrow(/numeric/);
  });

  it('rejects invalid JSON, non-objects, empty objects and non-string or empty secrets', () => {
    for (const raw of ['not-json', '["k1"]', '42', 'null', '{}', '{"k1":42}', '{"k1":""}']) {
      expect(() => parseSigningKeys(raw, undefined), raw).toThrow(ConfigError);
    }
  });

  it('rejects secrets shorter than 32 bytes (fail-closed like a missing key, SEC-07)', () => {
    expect(() => parseSigningKeys('{"k1":"a"}', undefined)).toThrow(ConfigError);
    expect(() => parseSigningKeys(`{"k1":"${'x'.repeat(31)}"}`, undefined)).toThrow(/at least 32 bytes/);
    expect(parseSigningKeys(`{"k1":"${'x'.repeat(32)}"}`, undefined).activeKeyId).toBe('k1');
    // Bytes, not characters: 11 three-byte characters are 33 bytes.
    expect(parseSigningKeys(`{"k1":"${'鍵'.repeat(11)}"}`, undefined).activeKeyId).toBe('k1');
    // One weak key among strong ones fails the whole value.
    expect(() => parseSigningKeys(`{"k1":"${SECRET1}","old":"short"}`, 'k1')).toThrow(/"old"/);
  });

  it('the keys shipped for local use (compose, regression and probe scripts) satisfy the minimum', () => {
    const files = ['compose.yaml', 'tests/regression/run.sh', 'tests/security/probe.sh'];
    const values = files.flatMap((file) =>
      [
        ...readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').matchAll(
          /SESSION_SIGNING_KEYS[^{\n]*(\{"[^}]*\})/g,
        ),
      ].map((match) => [file, match[1]!] as const),
    );
    expect(values.map(([file]) => file)).toEqual(expect.arrayContaining(files));
    for (const [file, raw] of values) {
      expect(() => parseSigningKeys(raw, undefined), file).not.toThrow();
    }
  });

  it('treats "__proto__" as an ordinary key id and never resolves prototype members', () => {
    const parsed = parseSigningKeys(`{"__proto__":"${SECRET1}"}`, undefined);
    expect(parsed.activeKeyId).toBe('__proto__');
    expect(parsed.keys.get('__proto__')).toBe(SECRET1);
    expect(parsed.keys.get('toString')).toBeUndefined();
  });
});

describe('getSigningKeys / getConfig (lazy, from void/env)', () => {
  beforeEach(() => {
    runtimeEnv.values = {};
  });
  afterEach(() => {
    runtimeEnv.values = {};
  });

  it('getConfig works without signing keys (health, cron and bearer paths never need them)', () => {
    runtimeEnv.values = {
      SESSION_TTL_MS: 1000,
      SYNC_COMMIT_WINDOW_LIMIT: 7,
      LOGIN_RATE_LIMIT_WINDOW_MS: 60_000,
      LOGIN_RATE_LIMIT_ACCOUNT_MAX: 30,
    };
    expect(getConfig()).toMatchObject({
      sessionTtlMs: 1000,
      commitWindowLimit: 7,
      loginAccountRateLimit: { windowMs: 60_000, max: 30 },
    });
  });

  it('getSigningKeys throws ConfigError only when a session operation asks for keys', () => {
    expect(() => getSigningKeys()).toThrow(ConfigError);
  });

  it('re-parses when the raw values change and caches otherwise', () => {
    runtimeEnv.values = { SESSION_SIGNING_KEYS: `{"k1":"${SECRET1}"}` };
    const first = getSigningKeys();
    expect(getSigningKeys()).toBe(first);
    runtimeEnv.values = { SESSION_SIGNING_KEYS: `{"k1":"${SECRET1}","k2":"${SECRET2}"}`, SESSION_ACTIVE_KEY_ID: 'k2' };
    expect(getSigningKeys().activeKeyId).toBe('k2');
  });
});

describe('getSetupToken (C3-01, fail-closed initial-setup secret)', () => {
  afterEach(() => {
    runtimeEnv.values = {};
  });

  it('unset, blank or shorter than 32 bytes → null (setup refused)', () => {
    for (const value of [undefined, '', '   ', 'x'.repeat(31), ` ${'x'.repeat(31)} `]) {
      runtimeEnv.values = { SETUP_TOKEN: value };
      expect(getSetupToken(), JSON.stringify(value)).toBeNull();
    }
  });

  it('a value of at least 32 bytes is returned trimmed', () => {
    runtimeEnv.values = { SETUP_TOKEN: ` ${'t'.repeat(32)}\n` };
    expect(getSetupToken()).toBe('t'.repeat(32));
    runtimeEnv.values = { SETUP_TOKEN: '鍵'.repeat(11) }; // 33 bytes
    expect(getSetupToken()).toBe('鍵'.repeat(11));
  });

  it('the tokens shipped for local use (compose, regression and probe scripts) satisfy the minimum', () => {
    const files = ['compose.yaml', 'tests/regression/run.sh', 'tests/security/probe.sh'];
    for (const file of files) {
      const text = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
      const match = /SETUP_TOKEN:-([A-Za-z0-9-]+)\}/.exec(text);
      expect(match, file).not.toBeNull();
      runtimeEnv.values = { SETUP_TOKEN: match![1] };
      expect(getSetupToken(), file).toBe(match![1]);
    }
  });
});

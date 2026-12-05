import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { envSchema } from '../../env';
import { ConfigError, getConfig, getSigningKeys, parseSigningKeys } from '../../src/server/config';

const runtimeEnv = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));

vi.mock('void/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('void/env')>()),
  env: new Proxy({}, { get: (_target, key: string) => runtimeEnv.values[key] }),
}));

const DAY_MS = 24 * 60 * 60 * 1000;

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
    expect(validate('PBKDF2_ITERATIONS', undefined)).toBe(600_000);
    expect(validate('LOGIN_RATE_LIMIT_WINDOW_MS', undefined)).toBe(900_000);
    expect(validate('LOGIN_RATE_LIMIT_MAX', undefined)).toBe(5);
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
    expect(validate('PBKDF2_ITERATIONS', '-5')).toBe(600_000);
  });

  it('signing key variables are optional strings', () => {
    expect(validate('SESSION_SIGNING_KEYS', undefined)).toBeUndefined();
    expect(validate('SESSION_ACTIVE_KEY_ID', 'k1')).toBe('k1');
  });
});

describe('parseSigningKeys', () => {
  it('single key → that key is active', () => {
    expect(parseSigningKeys('{"k1":"secret1"}', undefined)).toEqual({
      keys: new Map([['k1', 'secret1']]),
      activeKeyId: 'k1',
    });
  });

  it('several keys → SESSION_ACTIVE_KEY_ID selects the signing key, all keys stay for verification', () => {
    const parsed = parseSigningKeys('{"k1":"secret1","k2":"secret2"}', 'k2');
    expect(parsed.activeKeyId).toBe('k2');
    expect([...parsed.keys]).toEqual([
      ['k1', 'secret1'],
      ['k2', 'secret2'],
    ]);
  });

  it('fails closed when unset or blank (no insecure development fallback)', () => {
    expect(() => parseSigningKeys(undefined, undefined)).toThrow(ConfigError);
    expect(() => parseSigningKeys('  ', undefined)).toThrow('SESSION_SIGNING_KEYS is not set');
  });

  it('rejects an active key id that is not a key', () => {
    expect(() => parseSigningKeys('{"k1":"secret1","k2":"secret2"}', 'k9')).toThrow('SESSION_ACTIVE_KEY_ID');
  });

  it('rejects inherited property names as active key id', () => {
    expect(() => parseSigningKeys('{"k1":"secret1"}', 'toString')).toThrow(ConfigError);
    expect(() => parseSigningKeys('{"k1":"secret1"}', '__proto__')).toThrow(ConfigError);
  });

  it('requires SESSION_ACTIVE_KEY_ID with several keys', () => {
    expect(() => parseSigningKeys('{"k1":"secret1","k2":"secret2"}', undefined)).toThrow(
      'SESSION_ACTIVE_KEY_ID must be set when multiple signing keys are configured',
    );
  });

  it('rejects purely numeric key ids, with or without an explicit active key', () => {
    expect(() => parseSigningKeys('{"1":"secret1"}', undefined)).toThrow(/numeric/);
    expect(() => parseSigningKeys('{"k1":"secret1","2":"secret2"}', 'k1')).toThrow(/numeric/);
  });

  it('rejects invalid JSON, non-objects, empty objects and non-string or empty secrets', () => {
    for (const raw of ['not-json', '["k1"]', '42', 'null', '{}', '{"k1":42}', '{"k1":""}']) {
      expect(() => parseSigningKeys(raw, undefined), raw).toThrow(ConfigError);
    }
  });

  it('treats "__proto__" as an ordinary key id and never resolves prototype members', () => {
    const parsed = parseSigningKeys('{"__proto__":"secret1"}', undefined);
    expect(parsed.activeKeyId).toBe('__proto__');
    expect(parsed.keys.get('__proto__')).toBe('secret1');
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
    runtimeEnv.values = { SESSION_TTL_MS: 1000, SYNC_COMMIT_WINDOW_LIMIT: 7 };
    expect(getConfig()).toMatchObject({ sessionTtlMs: 1000, commitWindowLimit: 7 });
  });

  it('getSigningKeys throws ConfigError only when a session operation asks for keys', () => {
    expect(() => getSigningKeys()).toThrow(ConfigError);
  });

  it('re-parses when the raw values change and caches otherwise', () => {
    runtimeEnv.values = { SESSION_SIGNING_KEYS: '{"k1":"a"}' };
    const first = getSigningKeys();
    expect(getSigningKeys()).toBe(first);
    runtimeEnv.values = { SESSION_SIGNING_KEYS: '{"k1":"a","k2":"b"}', SESSION_ACTIVE_KEY_ID: 'k2' };
    expect(getSigningKeys().activeKeyId).toBe('k2');
  });
});

// C3-01 / ADR-0012: the initial-setup secret. verifySetupToken is fail-closed and constant-time.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifySetupToken } from '../../src/server/setup';

const runtimeEnv = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));

vi.mock('void/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('void/env')>()),
  env: new Proxy({}, { get: (_target, key: string) => runtimeEnv.values[key] }),
}));

const TOKEN = 'operator-setup-token-0123456789abcdef';

describe('verifySetupToken', () => {
  afterEach(() => {
    runtimeEnv.values = {};
  });

  it('without a configured SETUP_TOKEN nothing is accepted, not even an empty or any value', async () => {
    for (const configured of [undefined, '', 'short-token']) {
      runtimeEnv.values = { SETUP_TOKEN: configured };
      for (const presented of [undefined, null, '', configured ?? '', TOKEN]) {
        expect(await verifySetupToken(presented), `${configured}/${presented}`).toBe('not_configured');
      }
    }
  });

  it('with a configured token only the exact value is accepted', async () => {
    runtimeEnv.values = { SETUP_TOKEN: TOKEN };
    expect(await verifySetupToken(TOKEN)).toBe('ok');
    expect(await verifySetupToken(`  ${TOKEN}\n`)).toBe('ok'); // pasted with whitespace
    for (const presented of [undefined, null, '', `${TOKEN}x`, TOKEN.slice(0, -1), TOKEN.toUpperCase()]) {
      expect(await verifySetupToken(presented), String(presented)).toBe('mismatch');
    }
  });
});

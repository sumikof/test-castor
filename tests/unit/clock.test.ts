import { afterEach, expect, it } from 'vitest';
import { now, resetClock, setClock } from '../../src/server/clock';

afterEach(() => resetClock());

it('returns the real time by default', () => {
  const before = Date.now();
  const value = now();
  expect(value).toBeGreaterThanOrEqual(before);
  expect(value).toBeLessThanOrEqual(Date.now());
});

it('can be pinned and restored', () => {
  setClock(() => 1_700_000_000_000);
  expect(now()).toBe(1_700_000_000_000);
  resetClock();
  expect(now()).not.toBe(1_700_000_000_000);
});

// durable-objects/rate-limiter.ts: the fixed-window step and the Durable Object class, driven with an
// in-memory stand-in for DurableObjectState (cloudflare:workers and void/durable are not loadable in Node).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));
vi.mock('void/durable', () => ({ defineDurableObject: (definition: unknown) => definition }));

const { RateLimiterObject, rateStep, releaseStep } = await import('../../durable-objects/rate-limiter');

const LIMIT = { windowMs: 15 * 60_000, max: 5 };
const T0 = 1_800_000_000_000;

describe('rateStep (legacy fixed-window semantics)', () => {
  it('a check without a window opens nothing and allows', () => {
    expect(rateStep(undefined, T0, LIMIT, false)).toEqual({ window: undefined, decision: { allowed: true } });
  });

  it('the first counted call opens a window that ends windowMs later', () => {
    expect(rateStep(undefined, T0, LIMIT, true)).toEqual({
      window: { count: 1, resetAt: T0 + LIMIT.windowMs },
      decision: { allowed: true },
    });
  });

  it('allows up to max counted calls, then denies without counting, with Retry-After rounded up', () => {
    const full = { count: 5, resetAt: T0 + 10_500 };
    expect(rateStep({ count: 4, resetAt: full.resetAt }, T0, LIMIT, true).window).toEqual(full);
    expect(rateStep(full, T0, LIMIT, true)).toEqual({ window: full, decision: { allowed: false, retryAfterSec: 11 } });
    expect(rateStep(full, T0, LIMIT, false).decision).toEqual({ allowed: false, retryAfterSec: 11 });
  });

  it('an ended window restarts (resetAt <= now counts as ended)', () => {
    const ended = { count: 5, resetAt: T0 };
    expect(rateStep(ended, T0, LIMIT, false)).toEqual({ window: undefined, decision: { allowed: true } });
    expect(rateStep(ended, T0, LIMIT, true).window).toEqual({ count: 1, resetAt: T0 + LIMIT.windowMs });
  });
});

describe('releaseStep (refund of a reserved attempt, SEC-02)', () => {
  it('gives one counted attempt back within the open window', () => {
    expect(releaseStep({ count: 3, resetAt: T0 + 10 }, T0)).toEqual({ count: 2, resetAt: T0 + 10 });
  });

  it('the last attempt given back closes the window (as if nothing had been counted)', () => {
    expect(releaseStep({ count: 1, resetAt: T0 + 10 }, T0)).toBeUndefined();
  });

  it('nothing to give back without an open window', () => {
    expect(releaseStep(undefined, T0)).toBeUndefined();
    expect(releaseStep({ count: 4, resetAt: T0 }, T0)).toBeUndefined();
  });
});

function fakeState() {
  const data = new Map<string, unknown>();
  const state = {
    data,
    alarm: null as number | null,
    storage: {
      get: async (key: string) => structuredClone(data.get(key)),
      put: async (key: string, value: unknown) => {
        data.set(key, structuredClone(value));
      },
      setAlarm: async (at: number) => {
        state.alarm = at;
      },
      deleteAll: async () => {
        data.clear();
      },
      deleteAlarm: async () => {
        state.alarm = null;
      },
    },
  };
  return state;
}

describe('RateLimiterObject', () => {
  let state: ReturnType<typeof fakeState>;
  let limiter: InstanceType<typeof RateLimiterObject>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    state = fakeState();
    limiter = new RateLimiterObject(state as never, {} as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('check() never writes storage', async () => {
    expect(await limiter.check(LIMIT.windowMs, LIMIT.max)).toEqual({ allowed: true });
    expect(state.data.size).toBe(0);
    expect(state.alarm).toBeNull();
  });

  it('hit() counts, schedules the clean-up alarm at the end of the window, and denies beyond max', async () => {
    for (let i = 0; i < 5; i++) {
      expect(await limiter.hit(LIMIT.windowMs, LIMIT.max)).toEqual({ allowed: true });
    }
    expect(state.alarm).toBe(T0 + LIMIT.windowMs);
    expect(await limiter.check(LIMIT.windowMs, LIMIT.max)).toEqual({ allowed: false, retryAfterSec: 900 });
    expect(await limiter.hit(LIMIT.windowMs, LIMIT.max)).toEqual({ allowed: false, retryAfterSec: 900 });
    expect(state.data.get('window')).toEqual({ count: 5, resetAt: T0 + LIMIT.windowMs });
  });

  it('release() refunds one attempt; a full window becomes usable again (SEC-02 reserve → refund on success)', async () => {
    for (let i = 0; i < 5; i++) {
      await limiter.hit(LIMIT.windowMs, LIMIT.max);
    }
    expect(await limiter.hit(LIMIT.windowMs, LIMIT.max)).toEqual({ allowed: false, retryAfterSec: 900 });
    await limiter.release();
    expect(state.data.get('window')).toEqual({ count: 4, resetAt: T0 + LIMIT.windowMs });
    expect(await limiter.hit(LIMIT.windowMs, LIMIT.max)).toEqual({ allowed: true });
  });

  it('release() of the only attempt deletes the storage and the alarm', async () => {
    await limiter.hit(LIMIT.windowMs, LIMIT.max);
    await limiter.release();
    expect(state.data.size).toBe(0);
    expect(state.alarm).toBeNull();
    await limiter.release();
    expect(state.data.size).toBe(0);
  });

  it('the alarm deletes all storage once the window has ended (AC-198)', async () => {
    await limiter.hit(LIMIT.windowMs, LIMIT.max);
    vi.setSystemTime(T0 + LIMIT.windowMs);
    await limiter.alarm();
    expect(state.data.size).toBe(0);
    expect(await limiter.check(LIMIT.windowMs, LIMIT.max)).toEqual({ allowed: true });
  });

  it('an alarm that fires while a newer window is open re-arms instead of deleting', async () => {
    await limiter.hit(LIMIT.windowMs, LIMIT.max);
    vi.setSystemTime(T0 + LIMIT.windowMs);
    await limiter.hit(LIMIT.windowMs, LIMIT.max);
    state.alarm = null;
    await limiter.alarm();
    expect(state.data.get('window')).toEqual({ count: 1, resetAt: T0 + 2 * LIMIT.windowMs });
    expect(state.alarm).toBe(T0 + 2 * LIMIT.windowMs);
  });
});

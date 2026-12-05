import { DurableObject } from 'cloudflare:workers';
import { defineDurableObject } from 'void/durable';

/**
 * Fixed-window rate-limit counter, one instance per key (`login:<email>:<ip>`, `password:<userId>`,
 * `sync:<apiTokenId>`; ADR-0008). Shared by every isolate, unlike the legacy in-memory limiter (B-07).
 *
 * Each RPC is atomic: the object handles one call at a time and only awaits its own storage, so a
 * read-modify-write cannot interleave with another call. An alarm at the end of the window deletes
 * the object's storage, so keys never accumulate (AC-198).
 *
 * A native class (`defineDurableObject`) rather than `defineDurableState`: Durable State writes its
 * state record back after every method and alarm, which would leave one record per key behind forever.
 */

/** Counter of the current window. Absent (no storage at all) when no window is open. */
export interface RateWindow {
  count: number;
  /** Epoch ms at which the window ends. */
  resetAt: number;
}

/** Denied decisions carry the seconds until the window ends (ceil): the `Retry-After` value. */
export type RateDecision = { allowed: true } | { allowed: false; retryAfterSec: number };

export interface RateStep {
  /** The window after this call; undefined when nothing needs to be stored. */
  window: RateWindow | undefined;
  decision: RateDecision;
}

/**
 * One step of the legacy fixed-window algorithm: an expired (or missing) window restarts at `now`;
 * a full window denies without counting; otherwise the call is allowed and counted when `consume`.
 * A non-consuming check never opens a window.
 */
export function rateStep(
  current: RateWindow | undefined,
  at: number,
  limit: { windowMs: number; max: number },
  consume: boolean,
): RateStep {
  const open = current !== undefined && current.resetAt > at ? current : undefined;
  if (open !== undefined && open.count >= limit.max) {
    return { window: open, decision: { allowed: false, retryAfterSec: Math.ceil((open.resetAt - at) / 1000) } };
  }
  if (!consume) {
    return { window: open, decision: { allowed: true } };
  }
  const window = open ?? { count: 0, resetAt: at + limit.windowMs };
  return { window: { count: window.count + 1, resetAt: window.resetAt }, decision: { allowed: true } };
}

const WINDOW_KEY = 'window';

export class RateLimiterObject extends DurableObject {
  /** Is the key under its limit? Counts nothing (e.g. before a login attempt). */
  async check(windowMs: number, max: number): Promise<RateDecision> {
    return this.#step({ windowMs, max }, false);
  }

  /** Counts one attempt (a failed login, a sync request) and says whether it was within the limit. */
  async hit(windowMs: number, max: number): Promise<RateDecision> {
    return this.#step({ windowMs, max }, true);
  }

  override async alarm(): Promise<void> {
    const window = await this.ctx.storage.get<RateWindow>(WINDOW_KEY);
    if (window !== undefined && window.resetAt > Date.now()) {
      await this.ctx.storage.setAlarm(window.resetAt);
      return;
    }
    await this.ctx.storage.deleteAll();
  }

  async #step(limit: { windowMs: number; max: number }, consume: boolean): Promise<RateDecision> {
    const current = await this.ctx.storage.get<RateWindow>(WINDOW_KEY);
    const { window, decision } = rateStep(current, Date.now(), limit, consume);
    if (window !== undefined && (window.count !== current?.count || window.resetAt !== current.resetAt)) {
      await this.ctx.storage.put(WINDOW_KEY, window);
      if (window.resetAt !== current?.resetAt) {
        await this.ctx.storage.setAlarm(window.resetAt);
      }
    }
    return decision;
  }
}

export const RateLimiter = defineDurableObject({ name: 'rate-limiter', class: RateLimiterObject });

export default RateLimiter;

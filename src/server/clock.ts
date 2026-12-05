/**
 * The single source of "now" (epoch ms) for server code. Tests pin time with `setClock(() => t)` and
 * restore it with `resetClock()`; production code only ever calls `now()`.
 */
let source: () => number = Date.now;

export function now(): number {
  return source();
}

export function setClock(fn: () => number): void {
  source = fn;
}

export function resetClock(): void {
  source = Date.now;
}

import { useSyncExternalStore } from 'react';

const subscribe = () => () => undefined;

/** False during SSR and the hydration render, true once the component runs in the browser. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/**
 * Ref for a `<select>` whose choice matters before hydration: a choice made before React took
 * over the page fired no React event, so it is replayed as a `change` once the select is attached.
 */
export function replayEarlyChange(el: HTMLSelectElement | null): void {
  if (!el) {
    return;
  }
  const initial = Array.from(el.options).find((o) => o.defaultSelected) ?? el.options[0];
  if (initial && el.value !== initial.value) {
    queueMicrotask(() => el.dispatchEvent(new Event('change', { bubbles: true })));
  }
}

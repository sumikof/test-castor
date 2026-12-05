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

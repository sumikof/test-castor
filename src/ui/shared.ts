// Page-wide shared data added by the UI layer (typed through SharedData of request-context.ts).
import type { Flash } from './flash';

declare module '../server/auth/request-context' {
  interface SharedData {
    /** The toast of this page, resolved server-side by the loader (src/ui/server/flash.ts). */
    flash?: Flash | null;
  }
}

export type { Flash };

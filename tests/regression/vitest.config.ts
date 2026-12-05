// Black-box API regression suite config. Target-agnostic: the server under test is given by
// TMS_BASE_URL (see README.md / run-against-legacy.sh). This config intentionally does not import
// anything from the application source tree.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: __dirname,
    include: ['api/**/*.test.ts'],
    globalSetup: ['api/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Files are independent (each creates its own projects/users with unique names), but they run
    // one after another: the legacy cursor predicate is not scoped (see README "[legacy-bug?]"), so
    // rows created by a parallel file in the same millisecond could leak into another file's pages.
    // Tests inside a file run sequentially (they often build on each other's state).
    fileParallelism: false,
    sequence: { concurrent: false },
    reporters: ['default'],
  },
});

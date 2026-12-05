// DB test harness: a real D1 database (Miniflare, the same engine `vite dev` uses) with every
// migration in db/migrations applied. tests/db/setup.ts mocks `void/db` so that `db` points at it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { drizzle } from 'drizzle-orm/d1';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { Miniflare } from 'miniflare';
import * as schema from '../../db/schema';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations', import.meta.url));

export type TestDrizzle = DrizzleD1Database<typeof schema>;

export interface TestDatabase {
  /** Drizzle client with the app schema (what `db` from `void/db` resolves to in DB tests). */
  db: TestDrizzle;
  /** The raw D1 binding, for `prepare()`/`batch()`/`exec()` level checks. */
  d1: D1Database;
  dispose(): Promise<void>;
}

/** SQL statements of every migration file, in file-name order (drizzle-kit breakpoints split them). */
export function migrationStatements(): Array<string> {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .flatMap((name) =>
      readFileSync(join(MIGRATIONS_DIR, name), 'utf8')
        .split('--> statement-breakpoint')
        .map((statement) => statement.trim())
        .filter((statement) => statement !== ''),
    );
}

/** Starts an in-memory Miniflare D1, applies all migrations and returns clients for it. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: 'tms-db-test',
          compatibilityDate: '2026-06-01',
          env: { DB: { type: 'd1', id: crypto.randomUUID() } },
          manifest: {
            mainModule: 'index.mjs',
            modules: {
              'index.mjs': {
                type: 'esm',
                contents: 'export default { fetch: () => new Response(null, { status: 404 }) };',
              },
            },
          },
        },
      },
    ],
  });
  const d1 = await mf.getD1Database('DB');
  await d1.batch(migrationStatements().map((statement) => d1.prepare(statement)));
  return {
    db: drizzle(d1, { schema }),
    d1,
    dispose: () => mf.dispose(),
  };
}

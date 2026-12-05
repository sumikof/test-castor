// Setup file of the `db` Vitest project. Runs once per test file:
// - `void/db` is mocked so that `db` is a Drizzle client on a fresh Miniflare D1 with all migrations;
// - env.ts is registered so `void/env` returns the schema defaults (overridable via process.env).
import { afterAll, beforeAll, vi } from 'vitest';
import '../../env';
import { createTestDatabase } from './harness';
import type { TestDatabase } from './harness';
import { setCurrentTestDatabase } from './current';

let database: TestDatabase | undefined;

vi.mock('void/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('void/db')>();
  const { currentTestDatabase } = await import('./current');
  return {
    ...actual,
    // Resolved on every access, like Void's own lazy `db`.
    get db() {
      return currentTestDatabase().db;
    },
  };
});

beforeAll(async () => {
  database = await createTestDatabase();
  setCurrentTestDatabase(database);
});

afterAll(async () => {
  setCurrentTestDatabase(undefined);
  await database?.dispose();
});

import type { TestDatabase } from './harness';

let current: TestDatabase | undefined;

export function setCurrentTestDatabase(database: TestDatabase | undefined): void {
  current = database;
}

/** The test file's database (fresh per test file, created by tests/db/setup.ts). */
export function currentTestDatabase(): TestDatabase {
  if (!current) {
    throw new Error('No test database: run this file in the `db` Vitest project (tests/db/**)');
  }
  return current;
}

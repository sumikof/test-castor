// C3-03 on a real D1: a failing write's error, as the error middlewares log it, carries the SQL and
// the D1 reason but none of the bound values (email, password hash).
import { users } from '@schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorFields, log } from '../../src/server/log';
import { currentTestDatabase } from './current';
import { insertOrganization } from './fixtures';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('errorFields with a real D1 constraint violation', () => {
  it('logs no bound parameters', async () => {
    const organizationId = await insertOrganization();
    const row = {
      id: crypto.randomUUID(),
      organizationId,
      email: 'leak-check@example.com',
      passwordHash: 'pbkdf2-sha256$1000$c2VjcmV0LXNhbHQ$c2VjcmV0LWhhc2g',
      displayName: 'Leak Check',
      role: 'admin' as const,
      createdAt: 1,
      updatedAt: 1,
    };
    const { db } = currentTestDatabase();
    await db.insert(users).values(row);
    let failure: unknown;
    try {
      await db.insert(users).values({ ...row, id: crypto.randomUUID() }); // same (organization, email)
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('leak-check@example.com'); // Drizzle's raw message

    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    log('error', 'api_unhandled_error', { error: errorFields(failure) });
    const line = String(spy.mock.calls[0]?.[0]);
    expect(line).not.toContain('leak-check@example.com');
    expect(line).not.toContain('pbkdf2-sha256');
    expect(line).not.toContain('Leak Check');
    expect(line).toContain(String.raw`Failed query: insert into \"users\"`);
    expect(line).toContain('UNIQUE constraint failed');
  });
});

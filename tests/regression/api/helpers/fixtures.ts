// Fixture builders. Every helper creates uniquely-named resources so test files stay independent
// when run in parallel against ONE shared server instance.
//
// RULE: only api/users.test.ts may create additional *admin* users (the last-admin guard test relies
// on knowing the admin count). Everything else creates editor/viewer users.
import { expect } from 'vitest';
import { Client, adminClient, tokenClient } from './http';

let counter = 0;
export function uid(prefix = 'r'): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${counter}`;
}

export const PASSWORD = 'Fixture-Pass-123';

export async function createProject(admin: Client, name = uid('proj-'), repo_url?: string) {
  const r = await admin.post('/api/v1/projects', repo_url === undefined ? { name } : { name, repo_url });
  expect(r.status, r.text).toBe(201);
  return r.body as { id: string; name: string; repo_url: string | null };
}

export async function createUser(admin: Client, role: 'admin' | 'editor' | 'viewer', overrides: Partial<{ email: string; password: string; display_name: string }> = {}) {
  const email = overrides.email ?? `${uid('u')}@example.com`;
  const password = overrides.password ?? PASSWORD;
  const r = await admin.post('/api/v1/users', { email, password, display_name: overrides.display_name ?? `User ${email}`, role });
  expect(r.status, r.text).toBe(201);
  return { ...(r.body as { id: string; email: string; role: string; display_name: string }), password };
}

export async function loggedIn(email: string, password: string): Promise<Client> {
  const c = new Client();
  await c.login(email, password);
  return c;
}

/** Creates a user of the given role and returns a logged-in client for it. */
export async function userClient(admin: Client, role: 'editor' | 'viewer') {
  const u = await createUser(admin, role);
  return { user: u, client: await loggedIn(u.email, u.password) };
}

export async function issueToken(admin: Client, pid: string, name = uid('tok-')) {
  const r = await admin.post(`/api/v1/projects/${pid}/tokens`, { name });
  expect(r.status, r.text).toBe(201);
  return r.body as { id: string; name: string; token: string; created_at: number };
}

export function tcBody(overrides: Record<string, unknown> = {}) {
  return {
    title: `TC ${uid()}`,
    category: 'normal',
    given: 'a precondition',
    when: 'an action',
    then: 'an outcome',
    ...overrides,
  };
}

export async function createTestCase(c: Client, pid: string, overrides: Record<string, unknown> = {}) {
  const r = await c.post(`/api/v1/projects/${pid}/testcases`, tcBody(overrides));
  expect(r.status, r.text).toBe(201);
  return r.body as any;
}

export function tcPath(pid: string, id?: string, suffix = '') {
  return `/api/v1/projects/${pid}/testcases${id ? `/${id}` : ''}${suffix}`;
}

export function ifMatch(version: number) {
  return { 'if-match': `"${version}"` };
}

/** Observation payload for sync chunk. */
export function obs(external_ref: string, fingerprint: string, observed: Partial<Record<string, unknown>> = {}, extra: Record<string, unknown> = {}) {
  return {
    external_ref,
    fingerprint,
    observed: {
      title: `Title of ${external_ref}`,
      given: `given ${external_ref}`,
      when: `when ${external_ref}`,
      then: `then ${external_ref}`,
      parameters: [],
      source_ref: {},
      schema_version: '1.0',
      ...observed,
    },
    ...extra,
  };
}

/**
 * Runs a complete sync session (start → chunk(s) → commit until more:false) and returns
 * the final commit response body plus all intermediate commit statuses.
 */
export async function runSync(sat: Client, pid: string, origin: string, observations: unknown[], chunkSize = 500) {
  const start = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin });
  expect(start.status, start.text).toBe(201);
  const token = start.body.sync_token as string;
  for (let i = 0; i < observations.length; i += chunkSize) {
    const ch = await sat.post(`/api/v1/projects/${pid}/sync/${token}/chunk`, { observations: observations.slice(i, i + chunkSize) });
    expect(ch.status, ch.text).toBe(200);
  }
  const commitStatuses: number[] = [];
  for (let i = 0; i < 100; i++) {
    const c = await sat.post(`/api/v1/projects/${pid}/sync/${token}/commit`);
    commitStatuses.push(c.status);
    if (c.status === 200) return { token, commit: c.body, commitStatuses };
    expect(c.status, c.text).toBe(202);
  }
  throw new Error('commit did not converge');
}

export { Client, adminClient, tokenClient };

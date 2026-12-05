// Seeding helpers for UI specs: call the public REST API with the browser context's own session
// (cookie + documented X-CSRF-Token double-submit). Only used to arrange data; the behaviour under
// test is always exercised through the UI.
import { expect, type BrowserContext, type APIRequestContext, request as pwRequest } from '@playwright/test';
import { uid } from './env';

export async function csrfOf(ctx: BrowserContext): Promise<string> {
  const c = (await ctx.cookies()).find((x) => x.name === 'csrf');
  if (!c) throw new Error('no csrf cookie in context');
  return c.value;
}

/**
 * The session cookies are `Secure`; Playwright's APIRequestContext does not attach Secure cookies to
 * plain-http targets (the browser itself does for localhost), so the Cookie header is built explicitly.
 */
async function authHeaders(ctx: BrowserContext, mutating: boolean): Promise<Record<string, string>> {
  const cookies = await ctx.cookies();
  const h: Record<string, string> = { cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') };
  // The Void app checks Origin instead of a csrf cookie (ADR-0006): send the token only if one exists.
  if (mutating && cookies.some((c) => c.name === 'csrf')) h['x-csrf-token'] = await csrfOf(ctx);
  return h;
}

export async function apiPost(ctx: BrowserContext, path: string, data: unknown, headers: Record<string, string> = {}) {
  const r = await ctx.request.post(path, { data, headers: { ...(await authHeaders(ctx, true)), ...headers } });
  return { status: r.status(), body: await r.json().catch(() => null) };
}

export async function apiPatch(ctx: BrowserContext, path: string, data: unknown, headers: Record<string, string> = {}) {
  const r = await ctx.request.patch(path, { data, headers: { ...(await authHeaders(ctx, true)), ...headers } });
  return { status: r.status(), body: await r.json().catch(() => null) };
}

export async function apiGet(ctx: BrowserContext, path: string) {
  const r = await ctx.request.get(path, { headers: await authHeaders(ctx, false) });
  return { status: r.status(), body: await r.json().catch(() => null) };
}

export async function seedProject(ctx: BrowserContext, name = uid('ui-proj-')) {
  const r = await apiPost(ctx, '/api/v1/projects', { name });
  expect(r.status).toBe(201);
  return r.body as { id: string; name: string };
}

export async function seedTestCase(ctx: BrowserContext, pid: string, overrides: Record<string, unknown> = {}) {
  const r = await apiPost(ctx, `/api/v1/projects/${pid}/testcases`, {
    title: `UI TC ${uid()}`, category: 'normal', given: 'g', when: 'w', then: 't', ...overrides,
  });
  expect(r.status).toBe(201);
  return r.body as any;
}

export async function seedUser(ctx: BrowserContext, role: 'admin' | 'editor' | 'viewer', password = 'Ui-Fixture-Pass-1') {
  const email = `${uid('uiuser')}@example.com`;
  const r = await apiPost(ctx, '/api/v1/users', { email, password, display_name: `UI ${role} ${uid('')}`, role });
  expect(r.status).toBe(201);
  return { ...(r.body as { id: string; display_name: string }), email, password };
}

/** Bearer-token satellite client (no cookies). */
export async function satellite(ctx: BrowserContext, baseURL: string, pid: string): Promise<APIRequestContext> {
  const t = await apiPost(ctx, `/api/v1/projects/${pid}/tokens`, { name: uid('ui-sat-') });
  expect(t.status).toBe(201);
  return pwRequest.newContext({ baseURL, extraHTTPHeaders: { authorization: `Bearer ${t.body.token}` } });
}

export function observation(ref: string, fp: string, observed: Record<string, unknown> = {}) {
  return {
    external_ref: ref,
    fingerprint: fp,
    observed: {
      title: `Observed ${ref}`, given: `given ${fp}`, when: `when ${ref}`, then: `then ${ref}`,
      parameters: [], source_ref: { file: 'Spec.java', line: 1 }, schema_version: '1.0', ...observed,
    },
  };
}

export async function runSync(sat: APIRequestContext, pid: string, origin: string, observations: unknown[]) {
  const s = await sat.post(`/api/v1/projects/${pid}/sync/start`, { data: { origin } });
  expect(s.status()).toBe(201);
  const token = (await s.json()).sync_token;
  const ch = await sat.post(`/api/v1/projects/${pid}/sync/${token}/chunk`, { data: { observations } });
  expect(ch.status()).toBe(200);
  for (let i = 0; i < 20; i++) {
    const c = await sat.post(`/api/v1/projects/${pid}/sync/${token}/commit`);
    if (c.status() === 200) return c.json();
    expect(c.status()).toBe(202);
  }
  throw new Error('commit did not converge');
}

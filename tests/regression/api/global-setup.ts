// Vitest global setup: performs the one-shot initial setup (POST /api/v1/setup) against the target
// and hands the raw response to api/setup.test.ts via `provide`.
//
// The suite expects a FRESH instance (no organization yet). If the target was already set up
// (409) we only continue when the configured admin credentials work, so a developer can re-run
// against the same instance; api/setup.test.ts then skips its "first setup" shape assertions.
import type { TestProject } from 'vitest/node';
import { BASE_URL, ADMIN } from './helpers/env';

declare module 'vitest' {
  export interface ProvidedContext {
    setupResponse: { status: number; body: unknown };
  }
}

async function waitForServer() {
  const deadline = Date.now() + 30_000;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE_URL}/api/v1/auth/me`, { redirect: 'manual' });
      if (r.status > 0) return;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`server at ${BASE_URL} not reachable: ${String(lastErr)}`);
}

export default async function setup(project: TestProject) {
  await waitForServer();
  const r = await fetch(`${BASE_URL}/api/v1/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      organization_name: ADMIN.organizationName,
      admin_email: ADMIN.email,
      admin_password: ADMIN.password,
      admin_display_name: ADMIN.displayName,
    }),
  });
  const text = await r.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }

  if (r.status !== 201) {
    if (r.status !== 409) throw new Error(`initial setup failed: ${r.status} ${text}`);
    const login = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: ADMIN.email, password: ADMIN.password }),
    });
    if (login.status !== 200) {
      throw new Error('target is already set up and TMS_ADMIN_EMAIL/TMS_ADMIN_PASSWORD do not log in. Use a fresh instance.');
    }
  }
  project.provide('setupResponse', { status: r.status, body });
}

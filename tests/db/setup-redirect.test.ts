import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import setupRedirect from '../../middleware/05.setup-redirect';
import { insertOrganization } from './fixtures';

const app = new Hono();
app.use(setupRedirect);
app.all('*', (c) => c.text('page'));

async function location(path: string, method = 'GET') {
  const res = await app.request(`http://tms.test${path}`, { method });
  return res.status === 302 ? res.headers.get('location') : res.status;
}

describe('05.setup-redirect', () => {
  it('before setup: / and /login go to /setup, /setup renders', async () => {
    expect(await location('/')).toBe('/setup');
    expect(await location('/login')).toBe('/setup');
    expect(await location('/setup')).toBe(200);
  });

  it('never touches other paths or non-GET requests', async () => {
    for (const path of ['/projects', '/api/v1/health', '/app.css', '/__void/scheduled']) {
      expect(await location(path), path).toBe(200);
    }
    expect(await location('/login', 'POST')).toBe(200);
  });

  it('after setup: /setup goes to /login, / and /login render', async () => {
    await insertOrganization();
    expect(await location('/setup')).toBe('/login');
    expect(await location('/')).toBe(200);
    expect(await location('/login')).toBe(200);
    expect(await location('/setup', 'HEAD')).toBe('/login');
  });
});

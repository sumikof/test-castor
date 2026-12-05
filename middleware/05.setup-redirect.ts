import { organizations } from '@schema';
import { defineMiddleware } from 'void';
import { db } from 'void/db';

/** Pages that depend on whether initial setup (the single organization) exists. */
const SETUP_AWARE_PATHS = new Set(['/', '/login', '/setup']);

// Once an organization exists it never goes away, so `true` is cached for the isolate's lifetime.
// `false` is never cached: setup may complete in another isolate at any time.
let organizationExists = false;

/** Relative 302 like the legacy app. A plain Response keeps this independent of the typed page routes. */
function redirect(location: '/setup' | '/login'): Response {
  return new Response(null, { status: 302, headers: { location } });
}

async function hasOrganization(): Promise<boolean> {
  if (organizationExists) {
    return true;
  }
  const [row] = await db.select({ id: organizations.id }).from(organizations).limit(1);
  organizationExists = row !== undefined;
  return organizationExists;
}

/**
 * Setup guard for page GETs (feature-inventory §2.1–2.3): before setup `/` and `/login` go to
 * `/setup`; after setup `/setup` goes to `/login`. Other paths (API, assets, /__void) are untouched;
 * the remaining redirects of these pages (logged-in user etc.) belong to their loaders.
 */
export default defineMiddleware(async (c, next) => {
  if ((c.req.method !== 'GET' && c.req.method !== 'HEAD') || !SETUP_AWARE_PATHS.has(c.req.path)) {
    return next();
  }
  const exists = await hasOrganization();
  if (!exists && c.req.path !== '/setup') {
    return redirect('/setup');
  }
  if (exists && c.req.path === '/setup') {
    return redirect('/login');
  }
  return next();
});

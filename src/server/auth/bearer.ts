/**
 * Bearer credential parsing: the single source of truth for "does this request carry an API token?"
 * (SEC-01). middleware/03.api-origin.ts (CSRF exemption), middleware/04.session.ts (skip the cookie)
 * and the API guards (guards.ts, which re-exports these) all use these two functions, so they always
 * agree. Dependency-free so the early middleware can import it without pulling in the database.
 */

const BEARER_RE = /^Bearer (.+)$/i;
const BEARER_SCHEME_RE = /^bearer(?![a-z0-9!#$%&'*+.^_`|~-])/i;

/** The part of a request the bearer helpers read (works for Void's CloudContext and plain Hono contexts). */
interface AuthorizationSource {
  req: { header(name: 'authorization'): string | undefined };
}

/**
 * The bearer token of the request, if it sends `Authorization: Bearer <token>` (scheme case-insensitive,
 * exactly one space). The single parser for bearer credentials: middleware/03.api-origin.ts (CSRF
 * exemption), middleware/04.session.ts and the guards all use it, so they always agree (SEC-01).
 */
export function bearerTokenOf(c: AuthorizationSource): string | undefined {
  return BEARER_RE.exec(c.req.header('authorization') ?? '')?.[1];
}

/**
 * True when the request presents bearer credentials at all (`Authorization` scheme `Bearer`, well-formed
 * or not). Such a request is authenticated by the token alone and never by the session cookie: a header
 * that `bearerTokenOf` cannot parse is an invalid token, not a reason to fall back to the cookie (SEC-01).
 */
export function presentsBearer(c: AuthorizationSource): boolean {
  return BEARER_SCHEME_RE.test(c.req.header('authorization') ?? '');
}

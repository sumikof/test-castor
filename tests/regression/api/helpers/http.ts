// Minimal framework-agnostic HTTP client for the black-box API suite.
// - plain fetch, redirect: 'manual'
// - in-memory cookie jar (honours deletion via Max-Age=0 / past Expires)
// - "auto CSRF": for cookie-authenticated mutating requests it sends `x-csrf-token: <csrf cookie>`
//   (the documented double-submit contract). Tests that probe CSRF behaviour disable it explicitly.
import { BASE_URL, ADMIN } from './env';

export interface Res<T = any> {
  status: number;
  headers: Headers;
  text: string;
  body: T;
}

export interface ReqOpts {
  json?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  /** default true: attach x-csrf-token from the csrf cookie on POST/PATCH/PUT/DELETE */
  csrf?: boolean;
  /** override bearer token for this request ('' = send none even if client has one) */
  bearer?: string;
  /** default true: send cookies from the jar */
  cookies?: boolean;
}

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export class Client {
  readonly jar = new Map<string, string>();
  bearer?: string;

  constructor(opts: { bearer?: string } = {}) {
    this.bearer = opts.bearer;
  }

  cookie(name: string): string | undefined {
    return this.jar.get(name);
  }

  cookieHeader(): string {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  storeSetCookies(headers: Headers) {
    for (const sc of headers.getSetCookie()) {
      const parts = sc.split(';').map((s) => s.trim());
      const first = parts[0] ?? '';
      const eq = first.indexOf('=');
      if (eq < 0) continue;
      const name = first.slice(0, eq);
      const value = first.slice(eq + 1);
      const attrs = parts.slice(1).map((p) => p.toLowerCase());
      const maxAge = attrs.find((a) => a.startsWith('max-age='));
      const expires = parts.slice(1).find((p) => p.toLowerCase().startsWith('expires='));
      const deleted =
        value === '' ||
        (maxAge !== undefined && Number(maxAge.slice('max-age='.length)) <= 0) ||
        (expires !== undefined && Date.parse(expires.slice('expires='.length)) < Date.now());
      if (deleted) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }

  async req<T = any>(method: string, path: string, opts: ReqOpts = {}): Promise<Res<T>> {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    let body: string | undefined;
    if (opts.json !== undefined) {
      body = JSON.stringify(opts.json);
      headers['content-type'] ??= 'application/json';
    } else if (opts.rawBody !== undefined) {
      body = opts.rawBody;
    }
    const useCookies = opts.cookies !== false;
    if (useCookies && this.jar.size > 0) headers['cookie'] = this.cookieHeader();
    const bearer = opts.bearer !== undefined ? opts.bearer : this.bearer;
    if (bearer) headers['authorization'] = `Bearer ${bearer}`;
    const csrfCookie = this.jar.get('csrf');
    if (
      opts.csrf !== false && useCookies && MUTATING.has(method.toUpperCase()) && csrfCookie &&
      !Object.keys(headers).some((h) => h.toLowerCase() === 'x-csrf-token')
    ) {
      headers['x-csrf-token'] = csrfCookie;
    }
    const r = await fetch(BASE_URL + path, { method, headers, body, redirect: 'manual' });
    this.storeSetCookies(r.headers);
    const text = await r.text();
    let parsed: any = text;
    if (text.length > 0 && (r.headers.get('content-type') ?? '').includes('json')) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    } else if (text.length === 0) {
      parsed = null;
    }
    return { status: r.status, headers: r.headers, text, body: parsed as T };
  }

  get<T = any>(path: string, opts?: ReqOpts) { return this.req<T>('GET', path, opts); }
  post<T = any>(path: string, json?: unknown, opts: ReqOpts = {}) { return this.req<T>('POST', path, { ...opts, json }); }
  patch<T = any>(path: string, json?: unknown, opts: ReqOpts = {}) { return this.req<T>('PATCH', path, { ...opts, json }); }
  del<T = any>(path: string, opts?: ReqOpts) { return this.req<T>('DELETE', path, opts); }

  /** POST /api/v1/auth/login; throws unless 200. */
  async login(email: string, password: string): Promise<Res> {
    const r = await this.post('/api/v1/auth/login', { email, password });
    if (r.status !== 200) throw new Error(`login(${email}) failed: ${r.status} ${r.text}`);
    return r;
  }
}

/** A fresh client logged in as the bootstrap admin. */
export async function adminClient(): Promise<Client> {
  const c = new Client();
  await c.login(ADMIN.email, ADMIN.password);
  return c;
}

/** Bearer-only client (no cookies). */
export function tokenClient(token: string): Client {
  return new Client({ bearer: token });
}

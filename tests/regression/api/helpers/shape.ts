// Tiny structural matcher: asserts the EXACT key set of an object and the JSON type of each value.
// Volatile values (ids, timestamps) are only checked for type, never for value.
import { expect } from 'vitest';
import type { Res } from './http';

export type TypeSpec =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'null'
  | 'object'
  | 'array'
  | 'any'
  | `${string}|${string}`; // unions, e.g. 'integer|null'

export type Shape = Record<string, TypeSpec>;

function jsonType(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function matches(v: unknown, spec: TypeSpec): boolean {
  return spec.split('|').some((s) => {
    if (s === 'any') return true;
    if (s === 'integer') return typeof v === 'number' && Number.isInteger(v);
    return jsonType(v) === s;
  });
}

/** exact key set + per-key type */
export function expectShape(obj: unknown, shape: Shape, label = 'object') {
  expect(jsonType(obj), `${label} should be an object`).toBe('object');
  const o = obj as Record<string, unknown>;
  expect(Object.keys(o).sort(), `${label} key set`).toEqual(Object.keys(shape).sort());
  for (const [k, spec] of Object.entries(shape)) {
    expect(matches(o[k], spec), `${label}.${k} should be ${spec} but was ${JSON.stringify(o[k])}`).toBe(true);
  }
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Unified error envelope: {error:{code,message,details?,retryable}}.
 * Asserts HTTP status, code, retryable flag (when given) and that no other keys leak.
 */
export function expectError(res: Res, status: number, code: string, opts: { retryable?: boolean; details?: boolean } = {}) {
  expect(res.status, `status (body: ${res.text.slice(0, 300)})`).toBe(status);
  expect(res.headers.get('content-type') ?? '').toContain('application/json');
  const body = res.body as any;
  expect(Object.keys(body)).toEqual(['error']);
  const e = body.error;
  const allowed = ['code', 'message', 'retryable', 'details'];
  for (const k of Object.keys(e)) expect(allowed, `unexpected error key ${k}`).toContain(k);
  expect(e.code).toBe(code);
  expect(typeof e.message).toBe('string');
  expect(typeof e.retryable).toBe('boolean');
  if (opts.retryable !== undefined) expect(e.retryable).toBe(opts.retryable);
  if (opts.details === true) {
    expect(Array.isArray(e.details), 'details array expected').toBe(true);
    for (const d of e.details) expectShape(d, { path: 'string', msg: 'string' }, 'error.details[]');
  } else if (opts.details === false) {
    expect(e.details).toBeUndefined();
  }
  return e as { code: string; message: string; details?: Array<{ path: string; msg: string }>; retryable: boolean };
}

/** validation error whose details mention the given field paths */
export function expectValidation(res: Res, paths?: string[]) {
  const e = expectError(res, 422, 'VALIDATION_FAILED', { retryable: false });
  if (paths) {
    expect(Array.isArray(e.details), `details expected for ${paths.join(',')}`).toBe(true);
    const got = (e.details ?? []).map((d) => d.path);
    for (const p of paths) expect(got, `details should include path "${p}"`).toContain(p);
  }
  return e;
}

// ---- canonical resource shapes (contract) ----

export const USER_SHAPE: Shape = {
  id: 'string', email: 'string', display_name: 'string', role: 'string',
  created_at: 'integer', updated_at: 'integer', last_login_at: 'integer|null',
};

export const PROJECT_SHAPE: Shape = {
  id: 'string', name: 'string', repo_url: 'string|null', created_at: 'integer', updated_at: 'integer',
};
export const PROJECT_LIST_ITEM_SHAPE: Shape = { ...PROJECT_SHAPE, testcase_count: 'integer' };

export const TOKEN_ISSUE_SHAPE: Shape = { id: 'string', name: 'string', token: 'string', created_at: 'integer' };
export const TOKEN_LIST_ITEM_SHAPE: Shape = {
  id: 'string', name: 'string', created_at: 'integer', revoked_at: 'integer|null', last_used_at: 'integer|null',
};

export const TESTCASE_SHAPE: Shape = {
  id: 'string', title: 'string', target: 'string|null', category: 'string',
  given: 'string', when: 'string', then: 'string', parameters: 'array|null',
  status: 'string', is_stale: 'boolean', ownership: 'string', mirror_origin: 'string|null',
  drift: 'boolean', fingerprint: 'string|null', version: 'integer', confidence: 'number|null',
  source_ref: 'object|null', created_origin: 'string', metadata: 'object|null',
  created_at: 'integer', updated_at: 'integer',
};

export const TESTCASE_LIST_ITEM_SHAPE: Shape = {
  id: 'string', title: 'string', target: 'string|null', category: 'string', status: 'string',
  ownership: 'string', is_stale: 'boolean', drift: 'boolean', version: 'integer',
  created_at: 'integer', updated_at: 'integer',
};

export const PAGE_SHAPE: Shape = { items: 'array', total: 'integer', next_cursor: 'string|null', has_more: 'boolean' };

export const HISTORY_SHAPE: Shape = {
  id: 'string', test_case_id: 'string', actor: 'string', action: 'string', delta: 'object',
  created_at: 'integer', actor_display: 'string',
};

export const IDENTITY_SHAPE: Shape = {
  id: 'string', origin: 'string', external_ref: 'string', is_stale: 'boolean',
  last_seen_at: 'integer|null', created_at: 'integer',
};

export const OBSERVATION_SHAPE: Shape = {
  id: 'string', origin: 'string', fingerprint: 'string', observed: 'object', created_at: 'integer',
};
export const OBSERVED_SHAPE: Shape = {
  given: 'string', when: 'string', then: 'string', parameters: 'array', source_ref: 'object', schema_version: 'string',
};

export const DIFF_SHAPE: Shape = {
  has_drift: 'boolean', origin: 'string|null', observed_at: 'integer|null', canonical: 'object',
  latest_observation: 'object|null', diff: 'object|null',
};

export const ACCEPT_FP_SHAPE: Shape = {
  id: 'string', fingerprint: 'string|null', drift: 'boolean', version: 'integer', updated_at: 'integer',
};

export const SYNC_START_SHAPE: Shape = {
  sync_token: 'string', expires_at: 'integer', server_time: 'integer', max_chunk_size: 'integer',
};
export const SYNC_CHUNK_SHAPE: Shape = { accepted: 'integer', received: 'array' };
export const SYNC_COMMIT_DONE_SHAPE: Shape = {
  status: 'string', staled_count: 'integer', more: 'boolean', mappings: 'array',
};
export const SYNC_COMMIT_MORE_SHAPE: Shape = { status: 'string', more: 'boolean' };
export const SYNC_MAPPING_SHAPE: Shape = { external_ref: 'string', test_case_id: 'string', outcome: 'string' };
export const SYNC_STATUS_SHAPE: Shape = { origins: 'array', current: 'object' };

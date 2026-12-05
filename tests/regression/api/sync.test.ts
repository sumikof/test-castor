// Satellite sync protocol (docs/sync-protocol.md): start → chunk → commit, idempotency, windowing,
// errors, auth surface, status. Drift/stale semantics across syncs live in sync-drift.test.ts.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import {
  expectError, expectShape, expectValidation, SYNC_START_SHAPE, SYNC_CHUNK_SHAPE, SYNC_COMMIT_DONE_SHAPE,
  SYNC_COMMIT_MORE_SHAPE, SYNC_MAPPING_SHAPE, SYNC_STATUS_SHAPE, TESTCASE_SHAPE, HISTORY_SHAPE,
} from './helpers/shape';
import { createProject, issueToken, userClient, obs, tcPath, uid } from './helpers/fixtures';

describe('sync: happy path start → chunk → commit', () => {
  let admin: Client;
  let pid: string;
  let sat: Client;
  let tokenId: string;
  const origin = 'discovery-v1';

  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
    const t = await issueToken(admin, pid, 'discovery-ci');
    tokenId = t.id;
    sat = new Client({ bearer: t.token });
  });

  let syncToken: string;
  let mappings: any[];

  it('POST /sync/start → 201 {sync_token,expires_at,server_time,max_chunk_size=500}', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin });
    expect(r.status).toBe(201);
    expectShape(r.body, SYNC_START_SHAPE);
    expect(r.body.max_chunk_size).toBe(500);
    expect(r.body.sync_token.length).toBeGreaterThanOrEqual(16);
    // sliding expiry: ~10 minutes after server_time
    expect(r.body.expires_at - r.body.server_time).toBe(10 * 60 * 1000);
    syncToken = r.body.sync_token;
  });

  it('a second start for the same (project, origin) while active → 409 DUPLICATE_SYNC_SESSION', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin });
    expectError(r, 409, 'DUPLICATE_SYNC_SESSION', { retryable: false });
  });

  it('a different origin can start concurrently', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: 'testgen-junit.prod' });
    expect(r.status).toBe(201);
  });

  it('POST /chunk → 200 {accepted, received:[{external_ref,outcome:"inserted"}]}', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/${syncToken}/chunk`, {
      observations: [
        obs('com.example.PayTest#ok', 'fp-1', {
          title: '支払いが成功する', given: '残高がある', when: '支払う', then: '成功する',
          parameters: [{ name: 'p', inputs: { amount: 100 }, expected: { status: 'ok' } }],
          source_ref: { file: 'PayTest.java', line: 42 },
        }, { category: 'boundary', confidence: 0.95 }),
        obs('com.example.PayTest#ng', 'fp-1'),
      ],
    }, { headers: { 'idempotency-key': 'k-1' } });
    expect(r.status).toBe(200);
    expectShape(r.body, SYNC_CHUNK_SHAPE);
    expect(r.body.accepted).toBe(2);
    expect(r.body.received).toEqual([
      { external_ref: 'com.example.PayTest#ok', outcome: 'inserted' },
      { external_ref: 'com.example.PayTest#ng', outcome: 'inserted' },
    ]);
  });

  it('re-sending the same chunk is idempotent: outcome "duplicate"', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/${syncToken}/chunk`, {
      observations: [obs('com.example.PayTest#ng', 'fp-1')],
    }, { headers: { 'idempotency-key': 'k-1' } });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ accepted: 1, received: [{ external_ref: 'com.example.PayTest#ng', outcome: 'duplicate' }] });
  });

  it('nothing is visible in canonical before commit', async () => {
    const list = await admin.get(tcPath(pid));
    expect(list.body.total).toBe(0);
  });

  it('POST /commit → 200 {status:"completed",staled_count,more:false,mappings[created]}', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/${syncToken}/commit`);
    expect(r.status).toBe(200);
    expectShape(r.body, SYNC_COMMIT_DONE_SHAPE);
    expect(r.body.status).toBe('completed');
    expect(r.body.more).toBe(false);
    expect(r.body.staled_count).toBe(0);
    for (const m of r.body.mappings) expectShape(m, SYNC_MAPPING_SHAPE, 'mapping');
    expect(r.body.mappings.map((m: any) => [m.external_ref, m.outcome]).sort()).toEqual([
      ['com.example.PayTest#ng', 'created'],
      ['com.example.PayTest#ok', 'created'],
    ]);
    mappings = r.body.mappings;
  });

  it('commit is idempotent: re-commit returns the same result', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/${syncToken}/commit`);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('completed');
    expect(r.body.more).toBe(false);
    expect([...r.body.mappings].sort((a: any, b: any) => a.external_ref.localeCompare(b.external_ref)))
      .toEqual([...mappings].sort((a: any, b: any) => a.external_ref.localeCompare(b.external_ref)));
  });

  it('chunk after commit → 410 SESSION_EXPIRED', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/${syncToken}/chunk`, { observations: [obs('x#y', 'f')] });
    expectError(r, 410, 'SESSION_EXPIRED');
  });

  it('created canonical test cases: machine-owned drafts mirroring the observation', async () => {
    const ok = mappings.find((m) => m.external_ref === 'com.example.PayTest#ok');
    const r = await admin.get(tcPath(pid, ok.test_case_id));
    expect(r.status).toBe(200);
    expectShape(r.body, TESTCASE_SHAPE);
    expect(r.body).toMatchObject({
      title: '支払いが成功する', given: '残高がある', when: '支払う', then: '成功する',
      parameters: [{ name: 'p', inputs: { amount: 100 }, expected: { status: 'ok' } }],
      source_ref: { file: 'PayTest.java', line: 42 },
      category: 'boundary', confidence: 0.95, status: 'draft', ownership: 'machine',
      mirror_origin: origin, created_origin: origin, fingerprint: 'fp-1', drift: false, is_stale: false, version: 1,
      target: null, metadata: null,
    });
    const ng = await admin.get(tcPath(pid, mappings.find((m) => m.external_ref === 'com.example.PayTest#ng').test_case_id));
    expect(ng.body.category).toBe('normal'); // default when the observation has no category
    expect(ng.body.confidence).toBeNull();
  });

  it('created test case history: one "imported" entry by the token (actor_display = token name)', async () => {
    const id = mappings[0].test_case_id;
    const h = await admin.get(tcPath(pid, id, '/history'));
    expect(h.body.total).toBe(1);
    const e = h.body.items[0];
    expectShape(e, HISTORY_SHAPE);
    expect(e.action).toBe('imported');
    expect(e.actor).toBe(`token:${tokenId}`);
    expect(e.actor_display).toBe('discovery-ci');
    expect(e.delta).toEqual({});
  });

  it('after commit, a new session for the same origin can start', async () => {
    const r = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin });
    expect(r.status).toBe(201);
    expect(r.body.sync_token).not.toBe(syncToken);
  });

  it('GET /sync/status (token or session) → {origins:[latest committed per origin], current}', async () => {
    for (const c of [sat, admin]) {
      const r = await c.get(`/api/v1/projects/${pid}/sync/status`);
      expect(r.status).toBe(200);
      expectShape(r.body, SYNC_STATUS_SHAPE);
      expectShape(r.body.current, { unreviewed: 'integer', drift: 'integer', stale: 'integer' }, 'current');
      expect(r.body.current).toEqual({ unreviewed: 2, drift: 0, stale: 0 });
      // only the committed origin is listed (testgen-junit.prod is still active, never committed)
      expect(r.body.origins).toHaveLength(1);
      const o = r.body.origins[0];
      expectShape(o, { origin: 'string', last_committed_at: 'integer', last_summary: 'object' }, 'origin');
      expect(o.origin).toBe(origin);
      expectShape(o.last_summary, { created: 'integer', changed: 'integer', staled: 'integer' }, 'last_summary');
      expect(o.last_summary.created).toBe(2);
      expect(o.last_summary.staled).toBe(0);
    }
  });
});

describe('sync: windowed commit (more:true → 202, resume with same token)', () => {
  it('600 observations in 2 chunks: commit returns 202 {status:"in_progress",more:true} until 200 completed', async () => {
    const admin = await adminClient();
    const pid = (await createProject(admin)).id;
    const sat = new Client({ bearer: (await issueToken(admin, pid)).token });
    const observations = Array.from({ length: 600 }, (_, i) => obs(`win.T#m${i}`, 'f'));
    const start = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: 'win' });
    const token = start.body.sync_token;
    for (const slice of [observations.slice(0, 300), observations.slice(300)]) {
      const ch = await sat.post(`/api/v1/projects/${pid}/sync/${token}/chunk`, { observations: slice });
      expect(ch.status).toBe(200);
      expect(ch.body.accepted).toBe(300);
    }
    const statuses: number[] = [];
    let final: any;
    for (let i = 0; i < 50; i++) {
      const c = await sat.post(`/api/v1/projects/${pid}/sync/${token}/commit`);
      statuses.push(c.status);
      if (c.status === 202) {
        expectShape(c.body, SYNC_COMMIT_MORE_SHAPE);
        expect(c.body).toEqual({ status: 'in_progress', more: true });
        continue;
      }
      expect(c.status).toBe(200);
      final = c.body;
      break;
    }
    // Contract: with 600 refs at least one partial window happens (legacy window = 500 rows).
    // Set TMS_EXPECT_COMMIT_WINDOWING=0 if the target uses a larger window.
    if (process.env.TMS_EXPECT_COMMIT_WINDOWING !== '0') expect(statuses).toContain(202);
    expect(final.status).toBe('completed');
    expect(final.more).toBe(false);
    expect(final.mappings).toHaveLength(600);
    expect(new Set(final.mappings.map((m: any) => m.test_case_id)).size).toBe(600);
    expect(final.mappings.every((m: any) => m.outcome === 'created')).toBe(true);
    expect((await admin.get(tcPath(pid) + '?limit=1')).body.total).toBe(600);
  });
});

describe('sync: errors and validation', () => {
  let admin: Client;
  let pid: string;
  let sat: Client;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
    sat = new Client({ bearer: (await issueToken(admin, pid)).token });
  });

  it('origin must be lowercase [a-z0-9-_.], 1..128 chars', async () => {
    for (const bad of ['Discovery', 'has space', 'slash/x', '', 'o'.repeat(129), 'ü']) {
      expectValidation(await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: bad }), ['origin']);
    }
    expectValidation(await sat.post(`/api/v1/projects/${pid}/sync/start`, {}), ['origin']);
    expect((await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: 'a-b_c.d9' })).status).toBe(201);
    expect((await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: 'o'.repeat(128) })).status).toBe(201);
  });

  it('chunk/commit with an unknown sync token → 410 SESSION_EXPIRED', async () => {
    expectError(await sat.post(`/api/v1/projects/${pid}/sync/syn_unknown/chunk`, { observations: [obs('a#b', 'f')] }), 410, 'SESSION_EXPIRED');
    expectError(await sat.post(`/api/v1/projects/${pid}/sync/syn_unknown/commit`), 410, 'SESSION_EXPIRED');
  });

  it('chunk validation: 1..500 observations, required fields, printable ASCII refs ≤512, observed key set', async () => {
    const start = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: `val-${uid()}` });
    const url = `/api/v1/projects/${pid}/sync/${start.body.sync_token}/chunk`;
    expectValidation(await sat.post(url, { observations: [] }), ['observations']);
    expectValidation(await sat.post(url, {}), ['observations']);
    expectValidation(await sat.post(url, { observations: Array.from({ length: 501 }, (_, i) => obs(`r#${i}`, 'f')) }), ['observations']);
    expect((await sat.post(url, { observations: Array.from({ length: 500 }, (_, i) => obs(`r#${i}`, 'f')) })).status).toBe(200);

    const bad = (o: unknown) => sat.post(url, { observations: [o] });
    expectValidation(await bad(obs('x'.repeat(513), 'f')));
    expectValidation(await bad(obs('ref\twith-tab', 'f')));
    expectValidation(await bad(obs('ref-ü', 'f')));
    expectValidation(await bad(obs('ok#1', 'f'.repeat(513))));
    expectValidation(await bad(obs('ok#1', '')));
    expectValidation(await bad({ external_ref: 'ok#1', fingerprint: 'f' }));
    expectValidation(await bad(obs('ok#1', 'f', { title: '' })));
    expectValidation(await bad(obs('ok#1', 'f', { schema_version: undefined })));
    expectValidation(await bad(obs('ok#1', 'f', { parameters: 'nope' })));
    expectValidation(await bad(obs('ok#1', 'f', {}, { category: 'weird' })));
    expectValidation(await bad(obs('ok#1', 'f', {}, { confidence: 5 })));
    // observed ≤ 256 KiB
    expectValidation(await bad(obs('ok#1', 'f', { source_ref: { blob: 's'.repeat(256 * 1024) } })));
    expect((await bad(obs('ok#1', 'f', {}, { category: 'abnormal', confidence: 0.3, source_ref: { a: 1 } }))).status).toBe(200);
  });

  it('commit without any chunk completes with empty mappings', async () => {
    const start = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: `empty-${uid()}` });
    const r = await sat.post(`/api/v1/projects/${pid}/sync/${start.body.sync_token}/commit`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'completed', staled_count: 0, more: false, mappings: [] });
  });

  it('auth surface: sync start/chunk/commit are token-only (session → 401), revoked token → 401', async () => {
    expectError(await admin.post(`/api/v1/projects/${pid}/sync/start`, { origin: 'sess' }), 401, 'UNAUTHORIZED');
    expectError(await admin.post(`/api/v1/projects/${pid}/sync/syn_x/chunk`, { observations: [obs('a#b', 'f')] }), 401, 'UNAUTHORIZED');
    expectError(await admin.post(`/api/v1/projects/${pid}/sync/syn_x/commit`), 401, 'UNAUTHORIZED');
    expectError(await new Client().post(`/api/v1/projects/${pid}/sync/start`, { origin: 'anon' }), 401, 'UNAUTHORIZED');
    const t = await issueToken(admin, pid);
    await admin.del(`/api/v1/projects/${pid}/tokens/${t.id}`);
    expectError(await new Client({ bearer: t.token }).post(`/api/v1/projects/${pid}/sync/start`, { origin: 'revoked' }), 401, 'UNAUTHORIZED');
  });

  it('GET /sync/status: viewer session allowed; unauthenticated 401; no commits → empty origins', async () => {
    const { client } = await userClient(admin, 'viewer');
    const fresh = await createProject(admin);
    const r = await client.get(`/api/v1/projects/${fresh.id}/sync/status`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ origins: [], current: { unreviewed: 0, drift: 0, stale: 0 } });
    expectError(await new Client().get(`/api/v1/projects/${fresh.id}/sync/status`), 401, 'UNAUTHORIZED');
  });
});

describe('sync: per-token rate limit', () => {
  it('121st sync request within a minute → 429 RATE_LIMITED with Retry-After (retryable)', async () => {
    const admin = await adminClient();
    const pid = (await createProject(admin)).id;
    const t = await issueToken(admin, pid, 'rate-limited-token');
    const sat = new Client({ bearer: t.token });
    const statuses: number[] = [];
    let limited: any;
    for (let i = 0; i < 130; i++) {
      // invalid origin: cheap request that still counts against the limiter
      const r = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: 'INVALID' });
      statuses.push(r.status);
      if (r.status === 429) { limited = r; break; }
    }
    expect(statuses.slice(0, 120).every((s) => s === 422)).toBe(true);
    expect(statuses.length).toBe(121);
    expectError(limited, 429, 'RATE_LIMITED', { retryable: true });
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    // another token of the same project is not affected
    const other = new Client({ bearer: (await issueToken(admin, pid)).token });
    expect((await other.post(`/api/v1/projects/${pid}/sync/start`, { origin: 'other-token' })).status).toBe(201);
    // GET /sync/status is not rate limited
    expect((await sat.get(`/api/v1/projects/${pid}/sync/status`)).status).toBe(200);
  });
});


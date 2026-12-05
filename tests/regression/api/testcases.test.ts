// Test case CRUD, PATCH semantics, OCC, status state machine, archive, gherkin, history, RBAC.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectError, expectShape, expectValidation, TESTCASE_SHAPE, HISTORY_SHAPE, PAGE_SHAPE, UUID_RE } from './helpers/shape';
import { createProject, createTestCase, issueToken, userClient, tcPath, ifMatch, tcBody } from './helpers/fixtures';

describe('testcases: create / read', () => {
  let admin: Client;
  let pid: string;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
  });

  it('POST minimal → 201 full shape with manual defaults and ETag W/"1"', async () => {
    const r = await admin.post(tcPath(pid), { title: 'Minimal', category: 'normal', given: 'g', when: 'w', then: 't' });
    expect(r.status).toBe(201);
    expectShape(r.body, TESTCASE_SHAPE);
    expect(r.body.id).toMatch(UUID_RE);
    expect(r.body).toMatchObject({
      title: 'Minimal', target: null, category: 'normal', given: 'g', when: 'w', then: 't', parameters: null,
      status: 'draft', is_stale: false, ownership: 'human', mirror_origin: null, drift: false, fingerprint: null,
      version: 1, confidence: null, source_ref: null, created_origin: 'manual', metadata: null,
    });
    expect(r.body.updated_at).toBe(r.body.created_at);
    expect(r.headers.get('etag')).toBe('W/"1"');
  });

  it('POST with all optional fields round-trips them', async () => {
    const body = {
      title: 'Full', target: 'com.example.Svc#m', category: 'boundary', given: 'G', when: 'W', then: 'T',
      parameters: [{ name: 'p1', inputs: { a: 1 }, expected: 'ok' }, { inputs: [1, 2], expected: { e: true } }],
      status: 'approved', confidence: 0.75, source_ref: { file: 'A.java', line: 10 }, metadata: { tags: ['smoke', 'api'] },
    };
    const r = await admin.post(tcPath(pid), body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ...body, ownership: 'human', created_origin: 'manual', version: 1 });
    const g = await admin.get(tcPath(pid, r.body.id));
    expect(g.status).toBe(200);
    expectShape(g.body, TESTCASE_SHAPE);
    expect(g.body).toEqual(r.body);
    expect(g.headers.get('etag')).toBe('W/"1"');
  });

  it('every category is accepted', async () => {
    for (const category of ['normal', 'abnormal', 'boundary', 'error_handling']) {
      expect((await admin.post(tcPath(pid), tcBody({ category }))).status).toBe(201);
    }
  });

  it('GET unknown id → 404; unknown project → 404', async () => {
    expectError(await admin.get(tcPath(pid, '00000000-0000-0000-0000-000000000000')), 404, 'NOT_FOUND');
    expectError(await admin.get(tcPath('00000000-0000-0000-0000-000000000000')), 404, 'NOT_FOUND');
  });

  it('GET ?format=gherkin → text/plain Feature/Scenario (title as Feature when no target)', async () => {
    const tc = await createTestCase(admin, pid, { title: 'Pay succeeds', given: 'balance exists', when: 'pay', then: 'success' });
    const r = await admin.get(tcPath(pid, tc.id) + '?format=gherkin');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type') ?? '').toContain('text/plain');
    expect(r.text).toBe('Feature: Pay succeeds\n\n  Scenario: Pay succeeds\n    Given balance exists\n    When pay\n    Then success');
  });

  it('gherkin uses target as Feature name', async () => {
    const tc = await createTestCase(admin, pid, { title: 'T1', target: 'com.example.Pay#charge', given: 'g', when: 'w', then: 't' });
    const r = await admin.get(tcPath(pid, tc.id) + '?format=gherkin');
    expect(r.text).toBe('Feature: com.example.Pay#charge\n\n  Scenario: T1\n    Given g\n    When w\n    Then t');
  });

  it('gherkin with parameters → Scenario Outline + Examples table (inputs keys expanded)', async () => {
    const tc = await createTestCase(admin, pid, {
      title: 'Outline', given: 'g', when: 'w', then: 't',
      parameters: [{ inputs: { a: 1, b: 'x' }, expected: { ok: true } }, { inputs: { a: 2, b: 'y' }, expected: { ok: false } }],
    });
    const r = await admin.get(tcPath(pid, tc.id) + '?format=gherkin');
    expect(r.text).toBe(
      'Feature: Outline\n\n  Scenario Outline: Outline\n    Given g\n    When w\n    Then t\n\n    Examples:\n' +
      '      | a | b | expected     |\n      | 1 | x | {"ok":true}  |\n      | 2 | y | {"ok":false} |',
    );
  });

  it('gherkin with named parameter rows adds a name column', async () => {
    const tc = await createTestCase(admin, pid, {
      title: 'Named', given: 'g', when: 'w', then: 't', parameters: [{ name: 'a', inputs: { x: 1 }, expected: 'ok' }],
    });
    const r = await admin.get(tcPath(pid, tc.id) + '?format=gherkin');
    expect(r.text).toBe(
      'Feature: Named\n\n  Scenario Outline: Named\n    Given g\n    When w\n    Then t' +
      '\n\n    Examples:\n      | name | x | expected |\n      | a    | 1 | ok       |',
    );
  });

  it('gherkin: continuation lines of a multi-line step are indented under the step (SC-22)', async () => {
    const tc = await createTestCase(admin, pid, { title: 'ML', given: 'line1\nline2', when: 'w', then: 't' });
    const r = await admin.get(tcPath(pid, tc.id) + '?format=gherkin');
    expect(r.text).toBe('Feature: ML\n\n  Scenario: ML\n    Given line1\n      line2\n    When w\n    Then t');
  });
});

describe('testcases: PATCH semantics + OCC', () => {
  let admin: Client;
  let pid: string;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
  });

  it('PATCH requires If-Match → 428 PRECONDITION_REQUIRED (missing or malformed)', async () => {
    const tc = await createTestCase(admin, pid);
    expectError(await admin.patch(tcPath(pid, tc.id), { title: 'x' }), 428, 'PRECONDITION_REQUIRED');
    expectError(await admin.patch(tcPath(pid, tc.id), { title: 'x' }, { headers: { 'if-match': 'garbage' } }), 428, 'PRECONDITION_REQUIRED');
    expectError(await admin.patch(tcPath(pid, tc.id), { title: 'x' }, { headers: { 'if-match': '1' } }), 428, 'PRECONDITION_REQUIRED');
  });

  it('PATCH with matching strong or weak If-Match → 200, version+1, ETag updated', async () => {
    const tc = await createTestCase(admin, pid);
    const r1 = await admin.patch(tcPath(pid, tc.id), { title: 'strong' }, { headers: ifMatch(1) });
    expect(r1.status).toBe(200);
    expectShape(r1.body, TESTCASE_SHAPE);
    expect(r1.body.version).toBe(2);
    expect(r1.body.title).toBe('strong');
    expect(r1.headers.get('etag')).toBe('W/"2"');
    expect(r1.body.updated_at).toBeGreaterThanOrEqual(r1.body.created_at);
    const r2 = await admin.patch(tcPath(pid, tc.id), { title: 'weak' }, { headers: { 'if-match': 'W/"2"' } });
    expect(r2.status).toBe(200);
    expect(r2.body.version).toBe(3);
  });

  it('stale If-Match → 409 OCC_CONFLICT and nothing changes', async () => {
    const tc = await createTestCase(admin, pid);
    expect((await admin.patch(tcPath(pid, tc.id), { title: 'first' }, { headers: ifMatch(1) })).status).toBe(200);
    const conflict = await admin.patch(tcPath(pid, tc.id), { title: 'second' }, { headers: ifMatch(1) });
    expectError(conflict, 409, 'OCC_CONFLICT', { retryable: false });
    const g = await admin.get(tcPath(pid, tc.id));
    expect(g.body.title).toBe('first');
    expect(g.body.version).toBe(2);
  });

  it('two concurrent editors: exactly one wins', async () => {
    const tc = await createTestCase(admin, pid);
    const [a, b] = await Promise.all([
      admin.patch(tcPath(pid, tc.id), { title: 'A' }, { headers: ifMatch(1) }),
      admin.patch(tcPath(pid, tc.id), { title: 'B' }, { headers: ifMatch(1) }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await admin.get(tcPath(pid, tc.id))).body.version).toBe(2);
  });

  it('omitted keys unchanged, explicit null clears (target/parameters/confidence/metadata)', async () => {
    const tc = await createTestCase(admin, pid, {
      target: 'X#y', parameters: [{ inputs: 1, expected: 2 }], confidence: 0.5, metadata: { tags: ['a'] },
    });
    const r = await admin.patch(tcPath(pid, tc.id), { target: null, parameters: null, confidence: null, metadata: null }, { headers: ifMatch(1) });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ target: null, parameters: null, confidence: null, metadata: null, title: tc.title, given: tc.given, version: 2 });
  });

  it('no-op PATCH (same values / empty body) → 200 without version bump, even with a stale If-Match', async () => {
    const tc = await createTestCase(admin, pid, { title: 'same' });
    const same = await admin.patch(tcPath(pid, tc.id), { title: 'same' }, { headers: ifMatch(1) });
    expect(same.status).toBe(200);
    expect(same.body.version).toBe(1);
    const empty = await admin.patch(tcPath(pid, tc.id), {}, { headers: ifMatch(1) });
    expect(empty.status).toBe(200);
    expect(empty.body.version).toBe(1);
    expect((await admin.patch(tcPath(pid, tc.id), { title: 'changed' }, { headers: ifMatch(1) })).body.version).toBe(2);
    const staleNoop = await admin.patch(tcPath(pid, tc.id), { title: 'changed' }, { headers: ifMatch(1) });
    expect(staleNoop.status).toBe(200);
    expect(staleNoop.body.version).toBe(2);
    // history has no entries for no-ops
    const h = await admin.get(tcPath(pid, tc.id, '/history'));
    expect(h.body.items.map((i: any) => i.action)).toEqual(['updated', 'created']);
  });

  it('source_ref in PATCH is accepted but ignored (provenance column, not human-owned)', async () => {
    const tc = await createTestCase(admin, pid, { source_ref: { file: 'a' } });
    const r = await admin.patch(tcPath(pid, tc.id), { source_ref: { file: 'b' } }, { headers: ifMatch(1) });
    expect(r.status).toBe(200);
    expect(r.body.source_ref).toEqual({ file: 'a' });
    expect(r.body.version).toBe(1);
  });

  it('PATCH unknown id → 404', async () => {
    expectError(await admin.patch(tcPath(pid, '00000000-0000-0000-0000-000000000000'), { title: 'x' }, { headers: ifMatch(1) }), 404, 'NOT_FOUND');
  });

  it('PATCH validation errors → 422', async () => {
    const tc = await createTestCase(admin, pid);
    expectValidation(await admin.patch(tcPath(pid, tc.id), { title: '' }, { headers: ifMatch(1) }), ['title']);
    expectValidation(await admin.patch(tcPath(pid, tc.id), { status: 'bogus' }, { headers: ifMatch(1) }), ['status']);
    expectValidation(await admin.patch(tcPath(pid, tc.id), { category: 'weird' }, { headers: ifMatch(1) }), ['category']);
    expectValidation(await admin.patch(tcPath(pid, tc.id), { confidence: 2 }, { headers: ifMatch(1) }), ['confidence']);
    expectValidation(await admin.patch(tcPath(pid, tc.id), { given: null }, { headers: ifMatch(1) }), ['given']);
  });
});

describe('testcases: status state machine', () => {
  let admin: Client;
  let pid: string;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
  });

  async function setStatus(id: string, from: number, to: string) {
    return admin.patch(tcPath(pid, id), { status: to }, { headers: ifMatch(from) });
  }

  it('allowed: draft→approved→draft→archived→draft→archived; approved→archived', async () => {
    const tc = await createTestCase(admin, pid);
    let v = 1;
    for (const to of ['approved', 'draft', 'archived', 'draft']) {
      const r = await setStatus(tc.id, v, to);
      expect(r.status, `→${to}: ${r.text}`).toBe(200);
      expect(r.body.status).toBe(to);
      v = r.body.version;
      expect(v).toBeGreaterThan(1);
    }
    const tc2 = await createTestCase(admin, pid);
    expect((await setStatus(tc2.id, 1, 'approved')).status).toBe(200);
    const arch = await setStatus(tc2.id, 2, 'archived');
    expect(arch.status).toBe(200);
    expect(arch.body.status).toBe('archived');
  });

  it('forbidden: archived→approved → 422 VALIDATION_FAILED (must go through draft)', async () => {
    const tc = await createTestCase(admin, pid);
    expect((await setStatus(tc.id, 1, 'archived')).status).toBe(200);
    const r = await setStatus(tc.id, 2, 'approved');
    expectError(r, 422, 'VALIDATION_FAILED', { retryable: false });
    expect((await admin.get(tcPath(pid, tc.id))).body.status).toBe('archived');
  });

  it('an invalid transition rejects the whole PATCH atomically (other fields not applied)', async () => {
    const tc = await createTestCase(admin, pid, { title: 'orig' });
    await setStatus(tc.id, 1, 'archived');
    const r = await admin.patch(tcPath(pid, tc.id), { status: 'approved', title: 'new' }, { headers: ifMatch(2) });
    expectError(r, 422, 'VALIDATION_FAILED');
    const g = await admin.get(tcPath(pid, tc.id));
    expect(g.body.title).toBe('orig');
    expect(g.body.version).toBe(2);
  });

  it('status change writes a status_changed history entry with before/after delta', async () => {
    const tc = await createTestCase(admin, pid);
    await setStatus(tc.id, 1, 'approved');
    const h = await admin.get(tcPath(pid, tc.id, '/history'));
    const sc = h.body.items.find((i: any) => i.action === 'status_changed');
    expect(sc.delta).toEqual({ status: { before: 'draft', after: 'approved' } });
  });

  it('DELETE archives (200 full test case, version+1), is idempotent, then 404 for unknown', async () => {
    const tc = await createTestCase(admin, pid);
    const d1 = await admin.del(tcPath(pid, tc.id));
    expect(d1.status).toBe(200);
    expectShape(d1.body, TESTCASE_SHAPE);
    expect(d1.body.status).toBe('archived');
    expect(d1.body.version).toBe(2);
    expect(d1.headers.get('etag')).toBe('W/"2"');
    const d2 = await admin.del(tcPath(pid, tc.id));
    expect(d2.status).toBe(200);
    expect(d2.body.status).toBe('archived');
    expect(d2.body.version).toBe(2);
    // still retrievable (archive is not deletion)
    expect((await admin.get(tcPath(pid, tc.id))).body.status).toBe('archived');
    expectError(await admin.del(tcPath(pid, '00000000-0000-0000-0000-000000000000')), 404, 'NOT_FOUND');
  });
});

describe('testcases: history', () => {
  it('GET /history → page of entries newest first, actor + actor_display, field deltas', async () => {
    const admin = await adminClient();
    const me = (await admin.get('/api/v1/auth/me')).body;
    const pid = (await createProject(admin)).id;
    const tc = await createTestCase(admin, pid, { title: 'h0', given: 'g0' });
    await admin.patch(tcPath(pid, tc.id), { title: 'h1', given: 'g1' }, { headers: ifMatch(1) });
    const h = await admin.get(tcPath(pid, tc.id, '/history'));
    expect(h.status).toBe(200);
    expectShape(h.body, PAGE_SHAPE);
    expect(h.body.total).toBe(2);
    expect(h.body.has_more).toBe(false);
    expect(h.body.next_cursor).toBeNull();
    for (const e of h.body.items) expectShape(e, HISTORY_SHAPE, 'history');
    const [upd, created] = h.body.items;
    expect(created.action).toBe('created');
    expect(created.delta).toEqual({});
    expect(upd.action).toBe('updated');
    expect(upd.delta).toEqual({ title: { before: 'h0', after: 'h1' }, given: { before: 'g0', after: 'g1' } });
    expect(upd.actor).toBe(`user:${me.id}`);
    expect(upd.actor_display).toBe(me.display_name);
    expect(upd.test_case_id).toBe(tc.id);
  });

  it('history of unknown test case → 404', async () => {
    const admin = await adminClient();
    const pid = (await createProject(admin)).id;
    expectError(await admin.get(tcPath(pid, '00000000-0000-0000-0000-000000000000', '/history')), 404, 'NOT_FOUND');
  });
});

describe('testcases: RBAC + reach', () => {
  let admin: Client;
  let pid: string;
  let tcId: string;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
    tcId = (await createTestCase(admin, pid)).id;
  });

  it('viewer can read but not write (403 FORBIDDEN)', async () => {
    const { client } = await userClient(admin, 'viewer');
    expect((await client.get(tcPath(pid))).status).toBe(200);
    expect((await client.get(tcPath(pid, tcId))).status).toBe(200);
    expect((await client.get(tcPath(pid, tcId, '/history'))).status).toBe(200);
    expectError(await client.post(tcPath(pid), tcBody()), 403, 'FORBIDDEN');
    expectError(await client.patch(tcPath(pid, tcId), { title: 'x' }, { headers: ifMatch(1) }), 403, 'FORBIDDEN');
    expectError(await client.del(tcPath(pid, tcId)), 403, 'FORBIDDEN');
    expectError(await client.post(tcPath(pid, undefined, '/bulk'), { ids: [tcId], action: 'approve' }), 403, 'FORBIDDEN');
    expectError(await client.post(tcPath(pid, tcId, '/accept-fingerprint'), undefined, { headers: ifMatch(1) }), 403, 'FORBIDDEN');
  });

  it('editor can create, patch, delete', async () => {
    const { client } = await userClient(admin, 'editor');
    const tc = await createTestCase(client, pid);
    expect((await client.patch(tcPath(pid, tc.id), { title: 'ed' }, { headers: ifMatch(1) })).status).toBe(200);
    expect((await client.del(tcPath(pid, tc.id))).status).toBe(200);
  });

  it('API token: read-only GETs allowed, every write → 403 FORBIDDEN', async () => {
    const t = await issueToken(admin, pid);
    const sat = new Client({ bearer: t.token });
    expect((await sat.get(tcPath(pid))).status).toBe(200);
    const one = await sat.get(tcPath(pid, tcId));
    expect(one.status).toBe(200);
    expectShape(one.body, TESTCASE_SHAPE);
    expect((await sat.get(tcPath(pid, tcId) + '?format=gherkin')).status).toBe(200);
    for (const sub of ['/history', '/identities', '/observations', '/diff']) {
      expect((await sat.get(tcPath(pid, tcId, sub))).status, sub).toBe(200);
    }
    expectError(await sat.post(tcPath(pid), tcBody()), 403, 'FORBIDDEN');
    expectError(await sat.patch(tcPath(pid, tcId), { title: 'x' }, { headers: ifMatch(1) }), 403, 'FORBIDDEN');
    expectError(await sat.del(tcPath(pid, tcId)), 403, 'FORBIDDEN');
    expectError(await sat.post(tcPath(pid, undefined, '/bulk'), { ids: [tcId], action: 'approve' }), 403, 'FORBIDDEN');
    expectError(await sat.post(tcPath(pid, tcId, '/accept-fingerprint'), undefined, { headers: ifMatch(1) }), 403, 'FORBIDDEN');
  });

  it('unauthenticated → 401', async () => {
    expectError(await new Client().get(tcPath(pid)), 401, 'UNAUTHORIZED');
    expectError(await new Client().post(tcPath(pid), tcBody()), 401, 'UNAUTHORIZED');
  });
});

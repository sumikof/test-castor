// Multi-sync semantics: mirror promotion (machine-owned), drift (human-owned), stale / un-stale,
// per-origin identities, observations, structured diff, accept-fingerprint, sync status counters.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import {
  expectError, expectShape, DIFF_SHAPE, IDENTITY_SHAPE, OBSERVATION_SHAPE, OBSERVED_SHAPE, PAGE_SHAPE, ACCEPT_FP_SHAPE,
  expectValidation,
} from './helpers/shape';
import { createProject, createTestCase, issueToken, obs, runSync, tcPath, ifMatch } from './helpers/fixtures';

const ORIGIN = 'discovery-drift';

describe('drift / stale detection across syncs', () => {
  let admin: Client;
  let sat: Client;
  let pid: string;
  const id: Record<string, string> = {};
  const get = async (ref: string) => (await admin.get(tcPath(pid, id[ref]))).body;

  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
    sat = new Client({ bearer: (await issueToken(admin, pid)).token });
  });

  it('sync #1 creates r1, r2, r3 (machine-owned drafts)', async () => {
    const { commit } = await runSync(sat, pid, ORIGIN, [
      obs('r1', 'fp-a', { given: 'given-a' }),
      obs('r2', 'fp-a', { given: 'given-a' }),
      obs('r3', 'fp-a', { given: 'given-a' }),
    ]);
    expect(commit.staled_count).toBe(0);
    for (const m of commit.mappings) {
      expect(m.outcome).toBe('created');
      id[m.external_ref] = m.test_case_id;
    }
    expect(Object.keys(id).sort()).toEqual(['r1', 'r2', 'r3']);
    const st = await admin.get(`/api/v1/projects/${pid}/sync/status`);
    expect(st.body.current).toEqual({ unreviewed: 3, drift: 0, stale: 0 });
    expect(st.body.origins[0].last_summary).toMatchObject({ created: 3, staled: 0 });
  });

  it('a human edit transitions r1 machine → human (irreversible), version bumps', async () => {
    const r = await admin.patch(tcPath(pid, id.r1), { title: 'human title' }, { headers: ifMatch(1) });
    expect(r.status).toBe(200);
    expect(r.body.ownership).toBe('human');
    expect(r.body.version).toBe(2);
    expect(r.body.mirror_origin).toBe(ORIGIN);
    expect(r.body.fingerprint).toBe('fp-a');
  });

  it('diff with no drift: has_drift false, all observation fields null', async () => {
    const d = await admin.get(tcPath(pid, id.r1, '/diff'));
    expect(d.status).toBe(200);
    expectShape(d.body, DIFF_SHAPE);
    expect(d.body).toEqual({
      has_drift: false, origin: null, observed_at: null, latest_observation: null, diff: null,
      canonical: { given: 'given-a', when: 'when r1', then: 'then r1', parameters: [] },
    });
  });

  it('accept-fingerprint without drift → 422 NO_DRIFT', async () => {
    const r = await admin.post(tcPath(pid, id.r1, '/accept-fingerprint'), undefined, { headers: ifMatch(2) });
    expectError(r, 422, 'NO_DRIFT', { retryable: false });
  });

  it('sync #2 (r1 & r2 changed, r3 missing): r1 drifts, r2 is mirrored, r3 becomes stale', async () => {
    const { commit } = await runSync(sat, pid, ORIGIN, [
      obs('r1', 'fp-b', { title: 'new r1 title', given: 'given-b' }),
      obs('r2', 'fp-b', { title: 'new r2 title', given: 'given-b' }),
    ]);
    expect(commit.staled_count).toBe(1);
    expect(commit.mappings.map((m: any) => [m.external_ref, m.outcome]).sort()).toEqual([['r1', 'updated'], ['r2', 'updated']]);

    const r1 = await get('r1');
    expect(r1).toMatchObject({ ownership: 'human', drift: true, fingerprint: 'fp-a', title: 'human title', given: 'given-a', version: 2, is_stale: false });
    const r2 = await get('r2');
    expect(r2).toMatchObject({ ownership: 'machine', drift: false, fingerprint: 'fp-b', title: 'new r2 title', given: 'given-b', is_stale: false });
    expect(r2.version).toBe(1); // system updates never bump version
    const r3 = await get('r3');
    expect(r3).toMatchObject({ is_stale: true, drift: false, ownership: 'machine', given: 'given-a' });

    const st = await admin.get(`/api/v1/projects/${pid}/sync/status`);
    expect(st.body.current).toEqual({ unreviewed: 2, drift: 1, stale: 1 });
    expect(st.body.origins).toHaveLength(1);
    expect(st.body.origins[0].last_summary).toMatchObject({ created: 0, staled: 1 });
  });

  it('list filters drift=true / is_stale=true find them', async () => {
    const drift = await admin.get(tcPath(pid) + '?drift=true');
    expect(drift.body.items.map((i: any) => i.id)).toEqual([id.r1]);
    const stale = await admin.get(tcPath(pid) + '?is_stale=true');
    expect(stale.body.items.map((i: any) => i.id)).toEqual([id.r3]);
    expect((await admin.get(tcPath(pid) + '?ownership=machine')).body.total).toBe(2);
  });

  it('GET /diff with drift: canonical vs latest observation + per-field before/after', async () => {
    const d = await admin.get(tcPath(pid, id.r1, '/diff'));
    expectShape(d.body, DIFF_SHAPE);
    expect(d.body.has_drift).toBe(true);
    expect(d.body.origin).toBe(ORIGIN);
    expect(typeof d.body.observed_at).toBe('number');
    expect(d.body.canonical).toEqual({ given: 'given-a', when: 'when r1', then: 'then r1', parameters: [] });
    expect(d.body.latest_observation).toEqual({ given: 'given-b', when: 'when r1', then: 'then r1', parameters: [] });
    expect(d.body.diff).toEqual({ given: { before: 'given-a', after: 'given-b' } });
  });

  it('GET /identities: per-origin identity rows with stale flags', async () => {
    const i1 = await admin.get(tcPath(pid, id.r1, '/identities'));
    expect(i1.status).toBe(200);
    expect(Object.keys(i1.body)).toEqual(['items']);
    expect(i1.body.items).toHaveLength(1);
    expectShape(i1.body.items[0], IDENTITY_SHAPE, 'identity');
    expect(i1.body.items[0]).toMatchObject({ origin: ORIGIN, external_ref: 'r1', is_stale: false });
    const i3 = await admin.get(tcPath(pid, id.r3, '/identities'));
    expect(i3.body.items[0]).toMatchObject({ origin: ORIGIN, external_ref: 'r3', is_stale: true });
    expect(i3.body.items[0].last_seen_at).toBeLessThan(i1.body.items[0].last_seen_at);
  });

  it('GET /observations: change points only, newest first, observed has the 6 documented keys', async () => {
    const o = await admin.get(tcPath(pid, id.r1, '/observations'));
    expect(o.status).toBe(200);
    expectShape(o.body, PAGE_SHAPE);
    expect(o.body.total).toBe(2);
    for (const it of o.body.items) {
      expectShape(it, OBSERVATION_SHAPE, 'observation');
      expectShape(it.observed, OBSERVED_SHAPE, 'observed');
    }
    expect(o.body.items.map((x: any) => x.fingerprint)).toEqual(['fp-b', 'fp-a']);
    expect(o.body.items[0].origin).toBe(ORIGIN);
    expect(o.body.items[0].observed).toEqual({
      given: 'given-b', when: 'when r1', then: 'then r1', parameters: [], source_ref: {}, schema_version: '1.0',
    });
    // origin filter + pagination
    expect((await admin.get(tcPath(pid, id.r1, '/observations') + '?origin=someone-else')).body.total).toBe(0);
    expect((await admin.get(tcPath(pid, id.r1, '/observations') + `?origin=${ORIGIN}`)).body.total).toBe(2);
    expectValidation(await admin.get(tcPath(pid, id.r1, '/observations') + '?origin=UPPER'), ['origin']);
    expectValidation(await admin.get(tcPath(pid, id.r1, '/observations') + '?limit=101'), ['limit']);
  });

  it('accept-fingerprint requires If-Match (428) and rejects stale versions (409)', async () => {
    expectError(await admin.post(tcPath(pid, id.r1, '/accept-fingerprint')), 428, 'PRECONDITION_REQUIRED');
    expectError(await admin.post(tcPath(pid, id.r1, '/accept-fingerprint'), undefined, { headers: ifMatch(1) }), 409, 'OCC_CONFLICT');
    expect((await get('r1')).drift).toBe(true);
  });

  it('accept-fingerprint → 200 {id,fingerprint,drift:false,version+1,updated_at}; canonical content kept', async () => {
    const r = await admin.post(tcPath(pid, id.r1, '/accept-fingerprint'), undefined, { headers: ifMatch(2) });
    expect(r.status).toBe(200);
    expectShape(r.body, ACCEPT_FP_SHAPE);
    expect(r.body).toMatchObject({ id: id.r1, fingerprint: 'fp-b', drift: false, version: 3 });
    expect(r.headers.get('etag')).toBe('W/"3"');
    const r1 = await get('r1');
    expect(r1).toMatchObject({ drift: false, fingerprint: 'fp-b', title: 'human title', given: 'given-a', ownership: 'human' });
    expectError(await admin.post(tcPath(pid, id.r1, '/accept-fingerprint'), undefined, { headers: ifMatch(3) }), 422, 'NO_DRIFT');
  });

  it('[legacy-bug?] accept-fingerprint is recorded in history as action "status_changed" (delta drift/fingerprint)', async () => {
    const h = await admin.get(tcPath(pid, id.r1, '/history'));
    const top = h.body.items[0];
    expect(top.action).toBe('status_changed');
    expect(top.delta).toEqual({ drift: { before: true, after: false }, fingerprint: { before: 'fp-a', after: 'fp-b' } });
    expect(h.body.items.map((i: any) => i.action)).toEqual(['status_changed', 'updated', 'imported']);
  });

  it('sync #3 (r1 unchanged, r3 re-appears, r2 missing): r3 un-staled, r2 staled, outcomes "unchanged"', async () => {
    const { commit } = await runSync(sat, pid, ORIGIN, [
      obs('r1', 'fp-b', { title: 'new r1 title', given: 'given-b' }),
      obs('r3', 'fp-a', { given: 'given-a' }),
    ]);
    expect(commit.staled_count).toBe(1);
    expect(commit.mappings.map((m: any) => [m.external_ref, m.outcome]).sort()).toEqual([['r1', 'unchanged'], ['r3', 'unchanged']]);
    expect((await get('r3')).is_stale).toBe(false);
    expect((await get('r2')).is_stale).toBe(true);
    expect((await get('r1')).drift).toBe(false);
    const st = await admin.get(`/api/v1/projects/${pid}/sync/status`);
    expect(st.body.current).toEqual({ unreviewed: 2, drift: 0, stale: 1 });
  });

  it('chunk outcome "duplicate" when the fingerprint did not change since the last observation', async () => {
    const start = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: ORIGIN });
    const ch = await sat.post(`/api/v1/projects/${pid}/sync/${start.body.sync_token}/chunk`, {
      observations: [obs('r1', 'fp-b'), obs('r2', 'fp-c')],
    });
    expect(ch.body.received).toEqual([{ external_ref: 'r1', outcome: 'duplicate' }, { external_ref: 'r2', outcome: 'inserted' }]);
    const c = await sat.post(`/api/v1/projects/${pid}/sync/${start.body.sync_token}/commit`);
    expect(c.status).toBe(200);
    expect(c.body.mappings.map((m: any) => [m.external_ref, m.outcome]).sort()).toEqual([['r1', 'unchanged'], ['r2', 'updated']]);
  });

  it('the same external_ref from another origin creates a separate canonical test case', async () => {
    const { commit } = await runSync(sat, pid, 'other-origin', [obs('r1', 'fp-z')]);
    expect(commit.mappings).toHaveLength(1);
    expect(commit.mappings[0].outcome).toBe('created');
    expect(commit.mappings[0].test_case_id).not.toBe(id.r1);
    // per-origin stale: the other origin's sync did not stale anything of ORIGIN
    expect(commit.staled_count).toBe(0);
    const st = await admin.get(`/api/v1/projects/${pid}/sync/status`);
    expect(st.body.origins.map((o: any) => o.origin).sort()).toEqual([ORIGIN, 'other-origin'].sort());
  });

  it('human-owned archived test cases are not touched by later syncs; machine-owned edits are not overwritten', async () => {
    // r2 is machine-owned: archive it (becomes human) — next sync must not mirror into it
    const before = await get('r2');
    const del = await admin.del(tcPath(pid, id.r2));
    expect(del.body.ownership).toBe('human');
    const { commit } = await runSync(sat, pid, ORIGIN, [obs('r2', 'fp-d', { title: 'should not apply' }), obs('r1', 'fp-b'), obs('r3', 'fp-a')]);
    expect(commit.mappings.find((m: any) => m.external_ref === 'r2').test_case_id).toBe(id.r2);
    const r2 = await get('r2');
    expect(r2.status).toBe('archived');
    expect(r2.title).toBe(before.title);
    expect(r2.drift).toBe(false); // drift is not recorded for archived test cases
  });

  it('manual test cases (fingerprint null) are never marked drift/stale by syncs', async () => {
    const m = await createTestCase(admin, pid, { title: 'manual' });
    await runSync(sat, pid, ORIGIN, [obs('r1', 'fp-b')]);
    const g = (await admin.get(tcPath(pid, m.id))).body;
    expect(g).toMatchObject({ drift: false, is_stale: false, fingerprint: null, ownership: 'human' });
    expect((await admin.get(tcPath(pid, m.id, '/identities'))).body.items).toEqual([]);
    expect((await admin.get(tcPath(pid, m.id, '/observations'))).body.total).toBe(0);
  });
});

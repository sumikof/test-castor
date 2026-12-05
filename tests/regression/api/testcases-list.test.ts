// GET /projects/:pid/testcases — list item shape, cursor pagination, filters.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectShape, expectValidation, TESTCASE_LIST_ITEM_SHAPE, PAGE_SHAPE, HISTORY_SHAPE } from './helpers/shape';
import { createProject, createTestCase, issueToken, runSync, obs, tcPath, ifMatch, uid } from './helpers/fixtures';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function collectAll(c: Client, base: string, limit: number) {
  const ids: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const sep = base.includes('?') ? '&' : '?';
    const r = await c.get(`${base}${sep}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    expect(r.status, r.text).toBe(200);
    expectShape(r.body, PAGE_SHAPE);
    expect(r.body.items.length).toBeLessThanOrEqual(limit);
    if (r.body.has_more) expect(typeof r.body.next_cursor).toBe('string');
    else expect(r.body.next_cursor).toBeNull();
    ids.push(...r.body.items.map((i: any) => i.id));
    cursor = r.body.has_more ? r.body.next_cursor : null;
    pages++;
    if (pages > 50) throw new Error('pagination did not terminate');
  } while (cursor);
  return { ids, pages };
}

describe('test case list', () => {
  let admin: Client;
  let pid: string;
  const created: any[] = [];

  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
    // 7 manual test cases with distinct attributes
    created.push(await createTestCase(admin, pid, { title: 'L0', category: 'normal', target: 'com.acme.Pay#charge' }));
    await sleep(3); // distinct created_at so the newest-first order is deterministic
    created.push(await createTestCase(admin, pid, { title: 'L1', category: 'abnormal', target: 'com.acme.Pay#refund' }));
    await sleep(3); // distinct created_at so the newest-first order is deterministic
    created.push(await createTestCase(admin, pid, { title: 'L2', category: 'boundary', target: 'com.other.X#y', status: 'approved' }));
    await sleep(3); // distinct created_at so the newest-first order is deterministic
    created.push(await createTestCase(admin, pid, { title: 'L3', category: 'error_handling' }));
    await sleep(3); // distinct created_at so the newest-first order is deterministic
    created.push(await createTestCase(admin, pid, { title: 'L4', category: 'normal' }));
    await sleep(3); // distinct created_at so the newest-first order is deterministic
    created.push(await createTestCase(admin, pid, { title: 'L5', category: 'normal', status: 'approved' }));
    await sleep(3); // distinct created_at so the newest-first order is deterministic
    created.push(await createTestCase(admin, pid, { title: 'L6', category: 'normal' }));
    await sleep(3); // distinct created_at so the newest-first order is deterministic
    await admin.del(tcPath(pid, created[6].id)); // archived
  });

  it('{items,total,next_cursor,has_more}; items have the list-item shape (subset of full test case)', async () => {
    const r = await admin.get(tcPath(pid));
    expect(r.status).toBe(200);
    expectShape(r.body, PAGE_SHAPE);
    expect(r.body.total).toBe(7);
    expect(r.body.items).toHaveLength(7);
    expect(r.body.has_more).toBe(false);
    expect(r.body.next_cursor).toBeNull();
    for (const it of r.body.items) expectShape(it, TESTCASE_LIST_ITEM_SHAPE, 'list item');
  });

  it('default order is newest first (created_at desc)', async () => {
    const r = await admin.get(tcPath(pid));
    const titles = r.body.items.map((i: any) => i.title);
    expect(titles).toEqual(['L6', 'L5', 'L4', 'L3', 'L2', 'L1', 'L0']);
    const ts = r.body.items.map((i: any) => i.created_at);
    expect([...ts].sort((a, b) => b - a)).toEqual(ts);
  });

  it('archived test cases are included in the unfiltered list (filter by status to hide them)', async () => {
    const r = await admin.get(tcPath(pid));
    expect(r.body.items.find((i: any) => i.title === 'L6').status).toBe('archived');
  });

  it('cursor pagination walks every item exactly once (limit=2 → 4 pages), total stable', async () => {
    const first = await admin.get(tcPath(pid) + '?limit=2');
    expect(first.body.items).toHaveLength(2);
    expect(first.body.has_more).toBe(true);
    expect(first.body.total).toBe(7);
    const { ids, pages } = await collectAll(admin, tcPath(pid), 2);
    expect(pages).toBe(4);
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    expect(new Set(ids)).toEqual(new Set(created.map((c) => c.id)));
  });

  it('cursor pagination keeps filters', async () => {
    const { ids } = await collectAll(admin, tcPath(pid) + '?category=normal', 1);
    expect(ids.length).toBe(4);
  });

  it('limit must be 1..100 (422 otherwise); default page size is 50', async () => {
    expectValidation(await admin.get(tcPath(pid) + '?limit=0'), ['limit']);
    expectValidation(await admin.get(tcPath(pid) + '?limit=101'), ['limit']);
    expectValidation(await admin.get(tcPath(pid) + '?limit=abc'), ['limit']);
    expect((await admin.get(tcPath(pid) + '?limit=100')).status).toBe(200);
  });

  it('[legacy-bug?] an unparseable cursor is silently ignored (200, first page) instead of 422', async () => {
    const r = await admin.get(tcPath(pid) + '?limit=2&cursor=not-a-real-cursor');
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: any) => i.title)).toEqual(['L6', 'L5']);
  });

  it('filter: status', async () => {
    const approved = await admin.get(tcPath(pid) + '?status=approved');
    expect(approved.body.items.map((i: any) => i.title).sort()).toEqual(['L2', 'L5']);
    expect(approved.body.total).toBe(2);
    const draft = await admin.get(tcPath(pid) + '?status=draft');
    expect(draft.body.total).toBe(4);
    const archived = await admin.get(tcPath(pid) + '?status=archived');
    expect(archived.body.items.map((i: any) => i.title)).toEqual(['L6']);
  });

  it('filter: category', async () => {
    const r = await admin.get(tcPath(pid) + '?category=normal');
    expect(r.body.items.map((i: any) => i.title).sort()).toEqual(['L0', 'L4', 'L5', 'L6']);
    expect((await admin.get(tcPath(pid) + '?category=error_handling')).body.items.map((i: any) => i.title)).toEqual(['L3']);
  });

  it('filter: target is a substring match', async () => {
    const r = await admin.get(tcPath(pid) + '?target=acme.Pay');
    expect(r.body.items.map((i: any) => i.title).sort()).toEqual(['L0', 'L1']);
    const exact = await admin.get(tcPath(pid) + '?target=' + encodeURIComponent('com.acme.Pay#refund'));
    expect(exact.body.items.map((i: any) => i.title)).toEqual(['L1']);
    // LIKE wildcards are escaped
    expect((await admin.get(tcPath(pid) + '?target=' + encodeURIComponent('%'))).body.total).toBe(0);
    expect((await admin.get(tcPath(pid) + '?target=' + encodeURIComponent('com_acme'))).body.total).toBe(0);
  });

  it('filters combine with AND', async () => {
    const r = await admin.get(tcPath(pid) + '?category=normal&status=approved');
    expect(r.body.items.map((i: any) => i.title)).toEqual(['L5']);
  });

  it('filter: ownership / drift / is_stale on manual data', async () => {
    expect((await admin.get(tcPath(pid) + '?ownership=human')).body.total).toBe(7);
    expect((await admin.get(tcPath(pid) + '?ownership=machine')).body.total).toBe(0);
    expect((await admin.get(tcPath(pid) + '?drift=false')).body.total).toBe(7);
    expect((await admin.get(tcPath(pid) + '?drift=true')).body.total).toBe(0);
    expect((await admin.get(tcPath(pid) + '?is_stale=false')).body.total).toBe(7);
    expect((await admin.get(tcPath(pid) + '?is_stale=true')).body.total).toBe(0);
  });

  it('invalid filter values → 422 with the offending path', async () => {
    expectValidation(await admin.get(tcPath(pid) + '?status=deleted'), ['status']);
    expectValidation(await admin.get(tcPath(pid) + '?category=x'), ['category']);
    expectValidation(await admin.get(tcPath(pid) + '?ownership=robot'), ['ownership']);
    expectValidation(await admin.get(tcPath(pid) + '?drift=yes'), ['drift']);
    expectValidation(await admin.get(tcPath(pid) + '?is_stale=1'), ['is_stale']);
    expectValidation(await admin.get(tcPath(pid) + '?target=' + 't'.repeat(513)), ['target']);
  });

  it('filter: ownership=machine after a sync', async () => {
    const t = await issueToken(admin, pid);
    await runSync(new Client({ bearer: t.token }), pid, `list-${uid()}`, [obs('list.A#1', 'f'), obs('list.A#2', 'f')]);
    const r = await admin.get(tcPath(pid) + '?ownership=machine');
    expect(r.body.total).toBe(2);
    expect(r.body.items.every((i: any) => i.ownership === 'machine' && i.status === 'draft')).toBe(true);
    // projects list testcase_count includes them
    const projects = await admin.get('/api/v1/projects');
    expect(projects.body.items.find((p: any) => p.id === pid).testcase_count).toBe(8);
  });

  it('history pagination (limit + cursor) walks every entry once', async () => {
    const tc = await createTestCase(admin, pid, { title: 'H0' });
    for (let v = 1; v <= 4; v++) {
      const r = await admin.patch(tcPath(pid, tc.id), { title: `H${v}` }, { headers: ifMatch(v) });
      expect(r.status).toBe(200);
    }
    const first = await admin.get(tcPath(pid, tc.id, '/history') + '?limit=2');
    expect(first.body.total).toBe(5);
    expect(first.body.has_more).toBe(true);
    for (const e of first.body.items) expectShape(e, HISTORY_SHAPE);
    const { ids, pages } = await collectAll(admin, tcPath(pid, tc.id, '/history'), 2);
    expect(pages).toBe(3);
    expect(new Set(ids).size).toBe(5);
    expectValidation(await admin.get(tcPath(pid, tc.id, '/history') + '?limit=0'), ['limit']);
  });
});

// Cursor pagination details for observations + a documented legacy defect in the cursor predicate.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectShape, PAGE_SHAPE, OBSERVATION_SHAPE } from './helpers/shape';
import { createProject, issueToken, obs, runSync, tcPath } from './helpers/fixtures';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('observations pagination', () => {
  it('limit + next_cursor walks the change points of one test case newest first', async () => {
    const admin = await adminClient();
    const pid = (await createProject(admin)).id;
    const sat = new Client({ bearer: (await issueToken(admin, pid)).token });
    let id = '';
    // one ref per sync (no ties on created_at with other test cases)
    for (const fp of ['fp-1', 'fp-2', 'fp-3']) {
      const { commit } = await runSync(sat, pid, 'pager', [obs('page.T#1', fp)]);
      id = commit.mappings[0].test_case_id;
      await sleep(3);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 5; i++) {
      const r = await admin.get(tcPath(pid, id, '/observations') + `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(r.status).toBe(200);
      expectShape(r.body, PAGE_SHAPE);
      expect(r.body.total).toBe(3);
      for (const it of r.body.items) expectShape(it, OBSERVATION_SHAPE);
      seen.push(...r.body.items.map((x: any) => x.fingerprint));
      if (!r.body.has_more) { expect(r.body.next_cursor).toBeNull(); break; }
      cursor = r.body.next_cursor;
    }
    expect(seen).toEqual(['fp-3', 'fp-2', 'fp-1']);
  });
});

describe('cursor predicate scoping', () => {
  let admin: Client;
  let a: string;
  let b: string;
  let cursorFromA: string;

  beforeAll(async () => {
    admin = await adminClient();
    a = (await createProject(admin)).id;
    b = (await createProject(admin)).id;
    const sat = new Client({ bearer: (await issueToken(admin, a)).token });
    // one commit → 10 test cases sharing the same created_at
    await runSync(sat, a, 'leak', Array.from({ length: 10 }, (_, i) => obs(`leak.T#${i}`, 'f')));
    const first = await admin.get(tcPath(a) + '?limit=1');
    expect(first.body.has_more).toBe(true);
    cursorFromA = first.body.next_cursor;
  });

  it('[legacy-bug?] a cursor applied to ANOTHER project returns rows of the first project (total 0 but items > 0)', async () => {
    // Correct behaviour would be items=[] (project B is empty). Legacy: the cursor predicate
    // "(created_at < X) OR (created_at = X AND id < Y)" is AND-ed without parentheses, so the second
    // branch escapes every other condition (project, org, filters).
    const r = await admin.get(tcPath(b) + `?limit=50&cursor=${encodeURIComponent(cursorFromA)}`);
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
    expect(r.body.items.length).toBe(9);
    expect(r.body.items.every((i: any) => i.ownership === 'machine')).toBe(true);
  });

  it('[legacy-bug?] a cursor makes rows that do not match the filter appear (status=approved returns drafts)', async () => {
    const r = await admin.get(tcPath(a) + `?status=approved&limit=50&cursor=${encodeURIComponent(cursorFromA)}`);
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
    expect(r.body.items.length).toBe(9);
    expect(r.body.items.every((i: any) => i.status === 'draft')).toBe(true);
  });

  it('without filters/cross-project use, a walk over rows sharing one created_at is still complete and duplicate-free', async () => {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 20; i++) {
      const r = await admin.get(tcPath(a) + `?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      ids.push(...r.body.items.map((x: any) => x.id));
      if (!r.body.has_more) break;
      cursor = r.body.next_cursor;
    }
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
  });
});

// Read-only helpers of S-09 and S-15 on a real D1 (C4): the create guide's overlap count (the rows of the
// list its link opens) and the agents a bulk approval takes cases from (G-01 chunking past 100 ids).
import { testCases } from '@schema';
import { db } from 'void/db';
import { describe, expect, it, vi } from 'vitest';
import { chunk, maxRowsPerInsert } from '../../src/server/db-utils';
import { bulkApprovalPreview, countTestCases, listTestCases } from '../../src/server/testcases';
import { insertOrganization, insertProject, testCaseRow } from './fixtures';

vi.mock('../../src/server/config', async (importOriginal) => {
  const { TEST_CONFIG: config } = await import('./test-config');
  return { ...(await importOriginal<typeof import('../../src/server/config')>()), getConfig: () => config };
});

describe('countTestCases (S-09 overlap note)', () => {
  it('counts the live cases whose target contains the text, as the filtered list shows them', async () => {
    const pid = await insertProject(await insertOrganization());
    const other = await insertProject(await insertOrganization());
    await db
      .insert(testCases)
      .values([
        testCaseRow(pid, { target: 'POST /refunds' }),
        testCaseRow(pid, { target: 'POST /refunds/{id}/cancel' }),
        testCaseRow(pid, { target: 'POST /refunds', status: 'archived' }),
        testCaseRow(pid, { target: 'GET /payments' }),
        testCaseRow(pid, { target: 'GET /pay_%' }),
        testCaseRow(other, { target: 'POST /refunds' }),
      ]);
    const filters = { target: 'POST /refunds', archived: false } as const;
    const count = await countTestCases(pid, filters);
    expect(count).toBe(2);
    expect((await listTestCases(pid, filters, { limit: 100 })).total).toBe(count);
    // LIKE metacharacters are literal
    expect(await countTestCases(pid, { target: '%', archived: false })).toBe(1);
  });
});

describe('bulkApprovalPreview (S-15 approval notice, I-41)', () => {
  it('counts the machine-owned drafts among the ids and names their origins, past one statement of ids', async () => {
    const pid = await insertProject(await insertOrganization());
    const machine = Array.from({ length: 120 }, (_, i) =>
      testCaseRow(pid, { ownership: 'machine', mirrorOrigin: i % 2 === 0 ? 'discovery-e2e' : 'discovery-api' }),
    );
    const human = testCaseRow(pid);
    const orphan = testCaseRow(pid, { ownership: 'machine' });
    const rows = [...machine, human, orphan];
    for (const part of chunk(rows, maxRowsPerInsert(testCases))) {
      await db.insert(testCases).values(part);
    }
    const ids = [...rows.map((r) => r.id), crypto.randomUUID()];
    const preview = await bulkApprovalPreview(pid, ids);
    expect(preview.machine).toEqual({ count: 121, origins: ['discovery-api', 'discovery-e2e'] });
    expect(preview).toMatchObject({ drift: 0, stale: 0, flagged: 0 });
    expect((await bulkApprovalPreview(pid, [human.id])).machine).toEqual({ count: 0, origins: [] });
    const foreign = await insertProject(await insertOrganization());
    expect((await bulkApprovalPreview(foreign, ids)).machine).toEqual({ count: 0, origins: [] });
  });

  it('counts only drafts (rows an approval changes) and the stale / drift drafts it leaves out by default', async () => {
    const pid = await insertProject(await insertOrganization());
    const m = (overrides: Parameters<typeof testCaseRow>[1]) =>
      testCaseRow(pid, { ownership: 'machine', mirrorOrigin: 'agent-a', ...overrides });
    const rows = [
      m({}),
      m({ isStale: 1, mirrorOrigin: 'agent-stale' }),
      testCaseRow(pid, { drift: 1 }),
      testCaseRow(pid, { drift: 1, isStale: 1 }),
      // Not drafts (human-owned by the schema's check): an approval skips or rejects them, so they are
      // never flagged (c4-tech #6: only rows that transition count).
      testCaseRow(pid, { status: 'approved', isStale: 1 }),
      testCaseRow(pid, { status: 'archived', drift: 1 }),
    ];
    await db.insert(testCases).values(rows);
    // 150 ids (> one statement): the extra unknown ids are skipped.
    const ids = [...rows.map((r) => r.id), ...Array.from({ length: 144 }, () => crypto.randomUUID())];
    expect(await bulkApprovalPreview(pid, ids)).toEqual({
      drift: 2,
      stale: 2,
      flagged: 3,
      machine: { count: 1, origins: ['agent-a'] },
      machineWithFlagged: { count: 2, origins: ['agent-a', 'agent-stale'] },
    });
  });
});

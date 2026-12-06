// src/server/projects.ts and src/server/tokens.ts on a real D1.
import { apiTokens, projects, syncSessions, testCaseIdentities, testCases } from '@schema';
import { db, eq } from 'void/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashApiToken } from '../../src/server/auth/api-token';
import { chunk, maxRowsPerInsert } from '../../src/server/db-utils';
import { resetClock, setClock } from '../../src/server/clock';
import {
  createProject,
  findProject,
  listProjectOverviews,
  listProjects,
  projectAttention,
  toProjectJson,
  updateProject,
} from '../../src/server/projects';
import { listTestCases } from '../../src/server/testcases';
import { ATTENTION_FILTERS, parseListQuery } from '../../src/ui/testcase-list';
import {
  authenticateToken,
  issueToken,
  listTokens,
  revokeToken,
  toTokenJson,
  touchTokenLastUsed,
} from '../../src/server/tokens';
import { insertOrganization, insertProject, testCaseRow } from './fixtures';
import { TEST_CONFIG } from './test-config';

// The hub's 観測なし counter reads the identity TTL (`void/env` is not available here).
vi.mock('../../src/server/config', async (importOriginal) => {
  const { TEST_CONFIG: config } = await import('./test-config');
  return { ...(await importOriginal<typeof import('../../src/server/config')>()), getConfig: () => config };
});

afterEach(() => {
  resetClock();
  vi.restoreAllMocks();
});

describe('projects', () => {
  it('lists the organization’s projects oldest first with non-archived test case counts', async () => {
    const orgId = await insertOrganization();
    setClock(() => 100);
    const first = await createProject(orgId, { name: 'first', repoUrl: null });
    setClock(() => 200);
    const second = await createProject(orgId, { name: 'second', repoUrl: 'https://example.com/r' });
    await insertProject(await insertOrganization());
    await db
      .insert(testCases)
      .values([
        testCaseRow(first.id),
        testCaseRow(first.id, { status: 'approved' }),
        testCaseRow(first.id, { status: 'archived' }),
      ]);
    const listed = await listProjects(orgId);
    expect(listed.map((p) => [p.name, p.testcaseCount])).toEqual([
      ['first', 2],
      ['second', 0],
    ]);
    expect(toProjectJson(listed[1]!, listed[1]!.testcaseCount)).toEqual({
      id: second.id,
      name: 'second',
      repo_url: 'https://example.com/r',
      testcase_count: 0,
      created_at: 200,
      updated_at: 200,
    });
    expect(Object.keys(toProjectJson(second))).toEqual(['id', 'name', 'repo_url', 'created_at', 'updated_at']);
  });

  it('updates name / repo URL (undefined keeps, null clears) inside the organization only', async () => {
    const orgId = await insertOrganization();
    setClock(() => 100);
    const project = await createProject(orgId, { name: 'p', repoUrl: 'https://example.com/r' });
    setClock(() => 300);
    expect(await updateProject(orgId, project.id, { name: 'renamed' })).toMatchObject({
      name: 'renamed',
      repoUrl: 'https://example.com/r',
      updatedAt: 300,
    });
    expect(await updateProject(orgId, project.id, { repoUrl: null })).toMatchObject({ name: 'renamed', repoUrl: null });
    const otherOrg = await insertOrganization();
    expect(await updateProject(otherOrg, project.id, { name: 'stolen' })).toBeUndefined();
    expect(await findProject(otherOrg, project.id)).toBeUndefined();
    expect((await findProject(orgId, project.id))?.name).toBe('renamed');
  });
});

describe('tokens', () => {
  it('issues tms_ tokens stored only as their SHA-256 hash; lists never expose either', async () => {
    const pid = await insertProject(await insertOrganization());
    const { row, plaintext } = await issueToken(pid, 'ci');
    expect(plaintext).toMatch(/^tms_[A-Za-z0-9_-]{43}$/);
    const [stored] = await db.select().from(apiTokens).where(eq(apiTokens.id, row.id));
    expect(stored?.tokenHash).toBe(await hashApiToken(plaintext));
    const listed = (await listTokens(pid)).map(toTokenJson);
    expect(listed).toEqual([
      { id: row.id, name: 'ci', created_at: row.createdAt, revoked_at: null, last_used_at: null },
    ]);
    expect(JSON.stringify(listed)).not.toContain(plaintext);
  });

  it('authenticates valid tokens with their project and organization; revocation is idempotent and effective', async () => {
    const orgId = await insertOrganization();
    const pid = await insertProject(orgId);
    const { row, plaintext } = await issueToken(pid, 'ci');
    expect(await authenticateToken(plaintext)).toEqual({ tokenId: row.id, projectId: pid, organizationId: orgId });
    expect(await authenticateToken(`${plaintext}x`)).toBeUndefined();

    setClock(() => 1000);
    expect((await revokeToken(pid, row.id))?.revokedAt).toBe(1000);
    setClock(() => 2000);
    expect((await revokeToken(pid, row.id))?.revokedAt).toBe(1000);
    expect(await authenticateToken(plaintext)).toBeUndefined();
    expect((await listTokens(pid))[0]?.revokedAt).toBe(1000);
  });

  it('revoking through another project finds nothing and leaves the token valid', async () => {
    const orgId = await insertOrganization();
    const pid = await insertProject(orgId);
    const otherPid = await insertProject(orgId);
    const { row, plaintext } = await issueToken(pid, 'ci');
    expect(await revokeToken(otherPid, row.id)).toBeUndefined();
    expect(await authenticateToken(plaintext)).toBeDefined();
  });

  it('last_used_at is written at most once a minute', async () => {
    const pid = await insertProject(await insertOrganization());
    const { row } = await issueToken(pid, 'ci');
    const lastUsed = async () => (await db.select().from(apiTokens).where(eq(apiTokens.id, row.id)))[0]?.lastUsedAt;
    setClock(() => 100_000);
    await touchTokenLastUsed(row.id);
    expect(await lastUsed()).toBe(100_000);
    setClock(() => 159_999);
    await touchTokenLastUsed(row.id);
    expect(await lastUsed()).toBe(100_000);
    setClock(() => 160_000);
    await touchTokenLastUsed(row.id);
    expect(await lastUsed()).toBe(160_000);
  });

  it('inside the window no UPDATE is sent at all (per-isolate memo)', async () => {
    const pid = await insertProject(await insertOrganization());
    const { row } = await issueToken(pid, 'ci');
    const lastUsed = async () => (await db.select().from(apiTokens).where(eq(apiTokens.id, row.id)))[0]?.lastUsedAt;
    setClock(() => 1_000_000);
    await touchTokenLastUsed(row.id);
    // An old stored value would pass the SQL guard; it stays because the request sends no UPDATE.
    await db.update(apiTokens).set({ lastUsedAt: 1 }).where(eq(apiTokens.id, row.id));
    setClock(() => 1_059_999);
    await touchTokenLastUsed(row.id);
    expect(await lastUsed()).toBe(1);
    setClock(() => 1_060_000);
    await touchTokenLastUsed(row.id);
    expect(await lastUsed()).toBe(1_060_000);
  });
});

describe('project overviews (S-06 hub)', () => {
  const session = (projectId: string, origin: string, status: string, committedAt: number | null) => ({
    token: crypto.randomUUID(),
    projectId,
    origin,
    status,
    startedAt: 1,
    expiresAt: 2,
    committedAt,
  });

  it('counts every draft as 要レビュー (machine-owned part apart), drift / stale outside the archive; total includes archived', async () => {
    const orgId = await insertOrganization();
    const busy = await insertProject(orgId);
    const empty = await insertProject(orgId);
    const foreign = await insertProject(await insertOrganization());
    await db
      .insert(testCases)
      .values([
        testCaseRow(busy, { status: 'draft', ownership: 'machine' }),
        testCaseRow(busy, { status: 'draft', ownership: 'machine', drift: 1 }),
        testCaseRow(busy, { status: 'draft', ownership: 'human' }),
        testCaseRow(busy, { status: 'draft', ownership: 'human', isStale: 1 }),
        testCaseRow(busy, { status: 'approved', ownership: 'human', drift: 1, isStale: 1 }),
        testCaseRow(busy, { status: 'archived', ownership: 'human', drift: 1, isStale: 1 }),
        testCaseRow(foreign, { status: 'draft', ownership: 'machine', drift: 1, isStale: 1 }),
      ]);
    const listed = await listProjectOverviews(orgId);
    // Both fixtures share created_at, so the id breaks the tie: compare as a set.
    expect(listed.map((p) => p.id).sort()).toEqual([busy, empty].sort());
    const byId = new Map(listed.map((p) => [p.id, p]));
    expect(byId.get(busy)).toMatchObject({
      total: 6,
      review: 4,
      reviewMachine: 2,
      drift: 2,
      stale: 2,
      unobserved: 0,
      lastSync: null,
    });
    expect(byId.get(empty)).toMatchObject({
      total: 0,
      review: 0,
      reviewMachine: 0,
      drift: 0,
      stale: 0,
      lastSync: null,
    });
  });

  it('every attention count equals the length of the list its link opens (archived drift / stale rows included in the data)', async () => {
    const orgId = await insertOrganization();
    const pid = await insertProject(orgId);
    const rows = [
      testCaseRow(pid, { status: 'draft', ownership: 'machine' }),
      testCaseRow(pid, { status: 'draft', ownership: 'machine', isStale: 1 }),
      testCaseRow(pid, { status: 'draft', ownership: 'human', drift: 1 }),
      testCaseRow(pid, { status: 'approved', ownership: 'human', drift: 1 }),
      testCaseRow(pid, { status: 'approved', ownership: 'human', isStale: 1 }),
      testCaseRow(pid, { status: 'archived', ownership: 'human', drift: 1 }),
      testCaseRow(pid, { status: 'archived', ownership: 'human', isStale: 1 }),
      testCaseRow(pid, { status: 'archived', ownership: 'human', drift: 1, isStale: 1 }),
    ];
    for (const part of chunk(rows, maxRowsPerInsert(testCases))) {
      await db.insert(testCases).values(part);
    }
    const [overview] = await listProjectOverviews(orgId);
    const counts = await projectAttention(pid);
    expect(counts).toEqual({ review: 3, reviewMachine: 2, drift: 2, stale: 2, unobserved: 0 });
    expect(overview).toMatchObject(counts);
    // The link's URL, parsed back as the page does, lists exactly that many rows.
    const listed = async (filters: Record<string, unknown>) => {
      const params = new URLSearchParams(Object.entries(filters).map(([k, v]) => [k, String(v)]));
      const query = parseListQuery((key) => params.get(key) ?? undefined);
      return (await listTestCases(pid, query.filters, { limit: 100 })).total;
    };
    expect(await listed(ATTENTION_FILTERS.review)).toBe(counts.review);
    expect(await listed(ATTENTION_FILTERS.reviewMachine)).toBe(counts.reviewMachine);
    expect(await listed(ATTENTION_FILTERS.drift)).toBe(counts.drift);
    expect(await listed(ATTENTION_FILTERS.stale)).toBe(counts.stale);
    // Without the page-only archived=false the archived flags would leak in (the C1 mismatch).
    expect(await listed({ drift: true })).toBe(4);
    expect(await listed({ is_stale: true })).toBe(4);
    // A chosen status replaces archived=false (the status already says which rows).
    expect(await listed({ drift: true, archived: false, status: 'archived' })).toBe(2);
  });

  it('観測なし (I-38): approved cases no agent observes any more, exactly the rows of the S-08 unobserved=true link', async () => {
    const NOW = 1_000_000_000_000;
    const DAY = 24 * 60 * 60 * 1000;
    setClock(() => NOW);
    const orgId = await insertOrganization();
    const pid = await insertProject(orgId);
    const gone = testCaseRow(pid, { status: 'approved', mirrorOrigin: 'e2e' });
    const seen = testCaseRow(pid, { status: 'approved', mirrorOrigin: 'e2e' });
    const frozen = testCaseRow(pid, { status: 'approved', mirrorOrigin: 'e2e' });
    const staleApproved = testCaseRow(pid, { status: 'approved', isStale: 1 });
    const draftGone = testCaseRow(pid, { status: 'draft', ownership: 'machine' });
    await db.insert(testCases).values([gone, seen, frozen, staleApproved, draftGone]);
    const identity = (testCaseId: string, isStale: number, lastSeenAt: number) => ({
      id: crypto.randomUUID(),
      testCaseId,
      projectId: pid,
      origin: 'e2e',
      externalRef: `e2e:${testCaseId}`,
      isStale,
      lastSeenSyncToken: 'token',
      lastSeenAt,
      createdAt: 1,
    });
    await db
      .insert(testCaseIdentities)
      .values([
        identity(gone.id, 1, NOW - DAY),
        identity(seen.id, 0, NOW - DAY),
        identity(frozen.id, 1, NOW - TEST_CONFIG.identityTtlMs - DAY),
        identity(staleApproved.id, 1, NOW - DAY),
        identity(draftGone.id, 1, NOW - DAY),
      ]);
    const [overview] = await listProjectOverviews(orgId);
    expect(overview).toMatchObject({ unobserved: 1, stale: 1 });
    expect((await projectAttention(pid)).unobserved).toBe(1);
    const params = new URLSearchParams(Object.entries(ATTENTION_FILTERS.unobserved).map(([k, v]) => [k, String(v)]));
    const query = parseListQuery((key) => params.get(key) ?? undefined);
    const page = await listTestCases(pid, query.filters, { limit: 100 });
    expect(page.items.map((tc) => tc.id)).toEqual([gone.id]);
    expect(page.total).toBe(overview?.unobserved);
  });

  it('last sync is the newest committed session of any origin (active and expired ones do not count)', async () => {
    const orgId = await insertOrganization();
    const synced = await insertProject(orgId);
    const unsynced = await insertProject(orgId);
    await db
      .insert(syncSessions)
      .values([
        session(synced, 'api-crawler', 'committed', 300),
        session(synced, 'discovery-e2e', 'committed', 500),
        session(synced, 'discovery-e2e', 'committed', 100),
        session(synced, 'late-agent', 'expired', null),
        session(synced, 'busy-agent', 'active', null),
        session(unsynced, 'busy-agent', 'active', null),
      ]);
    const byId = new Map((await listProjectOverviews(orgId)).map((p) => [p.id, p]));
    expect(byId.get(synced)?.lastSync).toEqual({ at: 500, origin: 'discovery-e2e' });
    expect(byId.get(unsynced)?.lastSync).toBeNull();
  });

  it('aggregates more projects than one statement may bind (G-01) without losing any', async () => {
    const orgId = await insertOrganization();
    const ids = Array.from({ length: 205 }, () => crypto.randomUUID());
    for (const part of chunk(ids, maxRowsPerInsert(projects))) {
      await db
        .insert(projects)
        .values(part.map((id, i) => ({ id, organizationId: orgId, name: `p-${id}`, createdAt: 1, updatedAt: 1 })));
    }
    const last = ids.at(-1)!;
    await db
      .insert(testCases)
      .values([
        testCaseRow(ids[0]!, { status: 'draft', ownership: 'machine' }),
        testCaseRow(ids[150]!, { drift: 1 }),
        testCaseRow(last, { isStale: 1 }),
      ]);
    await db.insert(syncSessions).values(session(last, 'agent', 'committed', 42));
    const unobserved = testCaseRow(ids[204]!, { status: 'approved' });
    await db.insert(testCases).values(unobserved);
    await db.insert(testCaseIdentities).values({
      id: crypto.randomUUID(),
      testCaseId: unobserved.id,
      projectId: ids[204]!,
      origin: 'agent',
      externalRef: 'agent:gone',
      isStale: 1,
      lastSeenSyncToken: 'token',
      lastSeenAt: Date.now(),
      createdAt: 1,
    });
    const listed = await listProjectOverviews(orgId);
    expect(listed).toHaveLength(205);
    const byId = new Map(listed.map((p) => [p.id, p]));
    expect(byId.get(ids[0]!)).toMatchObject({ total: 1, review: 1, reviewMachine: 1 });
    expect(byId.get(ids[150]!)).toMatchObject({ total: 1, drift: 1 });
    expect(byId.get(last)).toMatchObject({ total: 2, stale: 1, unobserved: 1, lastSync: { at: 42, origin: 'agent' } });
    expect(listed.filter((p) => p.total > 0)).toHaveLength(3);
  });
});

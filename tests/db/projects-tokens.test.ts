// src/server/projects.ts and src/server/tokens.ts on a real D1.
import { apiTokens, testCases } from '@schema';
import { db, eq } from 'void/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashApiToken } from '../../src/server/auth/api-token';
import { resetClock, setClock } from '../../src/server/clock';
import { createProject, findProject, listProjects, toProjectJson, updateProject } from '../../src/server/projects';
import {
  authenticateToken,
  issueToken,
  listTokens,
  revokeToken,
  toTokenJson,
  touchTokenLastUsed,
} from '../../src/server/tokens';
import { insertOrganization, insertProject, testCaseRow } from './fixtures';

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

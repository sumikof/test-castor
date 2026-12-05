// Pure parts of the sync commit pipeline (ported from the legacy suite): mapping classification and
// the step-7 rollup rule.
import { describe, expect, it } from 'vitest';
import { classifySyncMappings, computeCanonicalIsStale, isIdentityLive } from '../../src/domain/sync-commit';
import type { SeenRef } from '../../src/domain/sync-commit';

function seen(externalRef: string, overrides: Partial<SeenRef> = {}): SeenRef {
  return { externalRef, stagedTestCaseId: null, identityTestCaseId: null, observed: false, ...overrides };
}

describe('classifySyncMappings', () => {
  it('staged ref → created (with the staged test case id)', () => {
    expect(classifySyncMappings([seen('new', { stagedTestCaseId: 'tc-new', identityTestCaseId: 'tc-new' })])).toEqual([
      { externalRef: 'new', testCaseId: 'tc-new', outcome: 'created' },
    ]);
  });

  it('not staged but observed → updated', () => {
    expect(classifySyncMappings([seen('chg', { identityTestCaseId: 'tc-1', observed: true })])).toEqual([
      { externalRef: 'chg', testCaseId: 'tc-1', outcome: 'updated' },
    ]);
  });

  it('only seen → unchanged', () => {
    expect(classifySyncMappings([seen('same', { identityTestCaseId: 'tc-2' })])).toEqual([
      { externalRef: 'same', testCaseId: 'tc-2', outcome: 'unchanged' },
    ]);
  });

  it('staging wins over an observation; order of the input is kept', () => {
    const result = classifySyncMappings([
      seen('a', { stagedTestCaseId: 'tc-a', observed: true }),
      seen('b', { identityTestCaseId: 'tc-b', observed: true }),
      seen('c', { identityTestCaseId: 'tc-c' }),
    ]);
    expect(result.map((m) => [m.externalRef, m.outcome])).toEqual([
      ['a', 'created'],
      ['b', 'updated'],
      ['c', 'unchanged'],
    ]);
  });

  it('a ref without any test case is left out', () => {
    expect(classifySyncMappings([seen('orphan', { observed: true })])).toEqual([]);
  });
});

describe('isIdentityLive (rollup TTL)', () => {
  const now = 1_700_000_000_000;
  const ttl = 90 * 24 * 60 * 60 * 1000;

  it('never seen → not live', () => {
    expect(isIdentityLive(null, now, ttl)).toBe(false);
  });
  it('within the TTL → live', () => {
    expect(isIdentityLive(now - 1000, now, ttl)).toBe(true);
  });
  it('exactly at the TTL boundary → not live (strict >)', () => {
    expect(isIdentityLive(now - ttl, now, ttl)).toBe(false);
  });
  it('past the TTL → not live (frozen)', () => {
    expect(isIdentityLive(now - ttl - 1, now, ttl)).toBe(false);
  });
});

describe('computeCanonicalIsStale (step 7 rollup rule)', () => {
  const now = 1_700_000_000_000;
  const ttl = 90 * 24 * 60 * 60 * 1000;

  it('no identity → not stale', () => {
    expect(computeCanonicalIsStale([], now, ttl)).toBe(false);
  });
  it('every live identity stale → stale', () => {
    expect(
      computeCanonicalIsStale(
        [
          { isStale: true, lastSeenAt: now - 1000 },
          { isStale: true, lastSeenAt: now - 2000 },
        ],
        now,
        ttl,
      ),
    ).toBe(true);
  });
  it('one live identity not stale → not stale', () => {
    expect(
      computeCanonicalIsStale(
        [
          { isStale: true, lastSeenAt: now - 1000 },
          { isStale: false, lastSeenAt: now - 2000 },
        ],
        now,
        ttl,
      ),
    ).toBe(false);
  });
  it('only frozen identities → not stale (a retired origin never blocks)', () => {
    expect(computeCanonicalIsStale([{ isStale: true, lastSeenAt: now - ttl - 1 }], now, ttl)).toBe(false);
  });
  it('frozen identities are ignored in a mix', () => {
    expect(
      computeCanonicalIsStale(
        [
          { isStale: false, lastSeenAt: now - 1000 },
          { isStale: true, lastSeenAt: now - ttl - 1 },
        ],
        now,
        ttl,
      ),
    ).toBe(false);
    expect(
      computeCanonicalIsStale(
        [
          { isStale: true, lastSeenAt: now - 1000 },
          { isStale: false, lastSeenAt: now - ttl - 1 },
        ],
        now,
        ttl,
      ),
    ).toBe(true);
  });
});

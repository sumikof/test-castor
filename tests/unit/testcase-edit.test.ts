// B-08 (SC-13): lossless edit-form saves.
import { describe, expect, it } from 'vitest';
import { editFormPatch } from '../../src/domain/testcase-edit';
import type { EditFormValues } from '../../src/domain/testcase-edit';
import { computeHumanPatch } from '../../src/domain/testcase-rules';
import type { HumanFields } from '../../src/domain/testcase-rules';

const current: HumanFields = {
  title: 't',
  target: null,
  category: 'normal',
  given: 'g',
  when: 'w',
  then: 'th',
  parameters: null,
  status: 'draft',
  confidence: 0.5,
  metadata: { tags: ['a'], owner: 'ci', score: 3 },
};

function formOf(values: HumanFields, overrides: Partial<EditFormValues> = {}): EditFormValues {
  const { metadata, ...fields } = values;
  const tags = metadata?.tags;
  return { ...fields, tags: Array.isArray(tags) ? tags.map(String) : [], ...overrides };
}

describe('editFormPatch', () => {
  it('an unedited save is a no-op for computeHumanPatch (no machine → human transition)', () => {
    const result = computeHumanPatch({ ...current, ownership: 'machine' }, editFormPatch(current, formOf(current)));
    expect(result).toMatchObject({ ok: true, changes: {}, ownershipTransition: false, statusChange: null });
  });

  it('[] and null parameters are equal', () => {
    expect(editFormPatch(current, formOf(current, { parameters: [] }))).not.toHaveProperty('parameters');
    const withEmpty = { ...current, parameters: [] };
    expect(editFormPatch(withEmpty, formOf(withEmpty, { parameters: null }))).not.toHaveProperty('parameters');
    const rows = [{ inputs: { x: 1 }, expected: 2 }];
    expect(editFormPatch(current, formOf(current, { parameters: rows })).parameters).toEqual(rows);
  });

  it('changed tags keep every other metadata key; metadata without tags counts as no tags', () => {
    expect(editFormPatch(current, formOf(current, { tags: ['a', 'b'] })).metadata).toEqual({
      tags: ['a', 'b'],
      owner: 'ci',
      score: 3,
    });
    const untagged = { ...current, metadata: { owner: 'ci' } };
    expect(editFormPatch(untagged, formOf(untagged, { tags: [] }))).not.toHaveProperty('metadata');
    const bare = { ...current, metadata: null };
    expect(editFormPatch(bare, formOf(bare, { tags: ['x'] })).metadata).toEqual({ tags: ['x'] });
  });
});

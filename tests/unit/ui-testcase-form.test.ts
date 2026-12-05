// The S-09 / S-11 form logic of the pages (src/ui/testcase-form.ts).
import { describe, expect, it } from 'vitest';
import { editFormPatch } from '../../src/domain/testcase-edit';
import { computeHumanPatch } from '../../src/domain/testcase-rules';
import type { HumanFields } from '../../src/domain/testcase-rules';
import { createTestCaseInput } from '../../src/schemas/testcases';
import {
  createPayload,
  editFormValues,
  issuesToErrors,
  parseFormBody,
  toFormValues,
  toParameters,
  validateForm,
} from '../../src/ui/testcase-form';

const stored: HumanFields = {
  title: 'Pay with an expired card ',
  target: 'com.example.Pay#charge',
  category: 'boundary',
  given: 'g',
  when: 'w',
  then: 't',
  parameters: [
    { name: 'n1', inputs: { month: 1 }, expected: { code: 'E1' } },
    { inputs: 'raw text', expected: 42 },
  ],
  status: 'approved',
  confidence: 0.8,
  metadata: { tags: ['smoke'], owner: 'ci' },
};

/** What the browser submits for form values. */
function submit(v: ReturnType<typeof toFormValues>) {
  return {
    title: v.title,
    target: v.target,
    category: v.category,
    given: v.given,
    when: v.when,
    then: v.then,
    'param_name[]': v.parameters.map((p) => p.name),
    'param_inputs[]': v.parameters.map((p) => p.inputs),
    'param_expected[]': v.parameters.map((p) => p.expected),
    'tags[]': v.tags,
  };
}

describe('parseFormBody', () => {
  it('drops blank parameter rows and blank / duplicate tags, trims title and target', () => {
    const v = parseFormBody({
      title: '  T  ',
      target: ' x ',
      category: 'nope',
      given: 'g',
      when: 'w',
      then: 't',
      'param_name[]': ['a', ''],
      'param_inputs[]': ['{}', ' '],
      'param_expected[]': ['e', ''],
      'tags[]': [' smoke ', 'smoke', '', 'pay'],
    });
    expect(v).toEqual({
      title: 'T',
      target: 'x',
      category: 'normal',
      given: 'g',
      when: 'w',
      then: 't',
      parameters: [{ name: 'a', inputs: '{}', expected: 'e' }],
      tags: ['smoke', 'pay'],
    });
  });

  it('accepts single (non-array) values', () => {
    const v = parseFormBody({ title: 'T', 'tags[]': 'one', 'param_inputs[]': '{"a":1}', 'param_expected[]': 'x' });
    expect(v.tags).toEqual(['one']);
    expect(v.parameters).toEqual([{ name: '', inputs: '{"a":1}', expected: 'x' }]);
  });
});

describe('validateForm', () => {
  it('reports the legacy messages keyed by field and row', () => {
    const errors = validateForm({
      ...parseFormBody({ title: '', given: ' ', when: 'w', then: 't' }),
      parameters: [
        { name: '', inputs: '', expected: '' },
        { name: '', inputs: '{not json', expected: 'x' },
      ],
    });
    expect(errors).toEqual({
      title: 'タイトルを入力してください',
      given: 'Given を入力してください',
      'param-inputs-0': 'inputs を JSON 形式で入力してください',
      'param-expected-0': 'expected を入力してください',
      'param-inputs-1': 'inputs は正しい JSON 形式で入力してください',
    });
  });

  it('accepts unchanged stored rows even when their inputs are not JSON text', () => {
    expect(validateForm(toFormValues(stored), stored.parameters ?? [])).toEqual({});
  });
});

describe('create', () => {
  it('builds a payload the API schema accepts (expected stays text, metadata only with tags)', () => {
    const v = parseFormBody({
      title: 'T',
      category: 'boundary',
      given: 'g',
      when: 'w',
      then: 't',
      'param_name[]': ['expired', ''],
      'param_inputs[]': ['{"month": 1}', '{"month": 12}'],
      'param_expected[]': ['error', 'error'],
      'tags[]': ['smoke'],
    });
    const parsed = createTestCaseInput.parse(createPayload(v));
    expect(parsed.parameters).toEqual([
      { name: 'expired', inputs: { month: 1 }, expected: 'error' },
      { inputs: { month: 12 }, expected: 'error' },
    ]);
    expect(parsed.metadata).toEqual({ tags: ['smoke'] });
    expect(parsed.target).toBeUndefined();
    expect(parsed.status).toBe('draft');
    expect(createPayload({ ...v, tags: [] })).not.toHaveProperty('metadata');
  });

  it('maps schema issues to fields or the form', () => {
    expect(
      issuesToErrors([
        { path: ['title'], message: 'too long' },
        { path: ['parameters', 0], message: 'too big' },
        { path: ['metadata'], message: 'ignored, form already set' },
      ]),
    ).toEqual({ title: 'too long', form: 'too big' });
  });
});

describe('edit (B-08)', () => {
  it('an unedited save is a no-op: no change at all', () => {
    const form = parseFormBody(submit(toFormValues(stored)));
    const patch = editFormPatch(stored, editFormValues(form, stored));
    const result = computeHumanPatch({ ...stored, ownership: 'machine' }, patch);
    expect(result.ok && Object.keys(result.changes)).toEqual([]);
  });

  it('keeps unchanged rows as stored (types included) even when reordered, converts edited rows', () => {
    const [first, second] = toFormValues(stored).parameters;
    const rows = [second!, { ...first!, expected: 'changed' }];
    expect(toParameters(rows, stored.parameters ?? [])).toEqual([
      { inputs: 'raw text', expected: 42 },
      { name: 'n1', inputs: { month: 1 }, expected: 'changed' },
    ]);
  });

  it('changing only the tags keeps the other metadata keys', () => {
    const form = parseFormBody({ ...submit(toFormValues(stored)), 'tags[]': ['smoke', 'pay'] });
    const patch = editFormPatch(stored, editFormValues(form, stored));
    expect(patch.metadata).toEqual({ tags: ['smoke', 'pay'], owner: 'ci' });
    expect(patch.title).toBe(stored.title);
  });

  it('removing every row clears the parameters', () => {
    const form = parseFormBody({
      ...submit(toFormValues(stored)),
      'param_name[]': [],
      'param_inputs[]': [],
      'param_expected[]': [],
    });
    expect(editFormPatch(stored, editFormValues(form, stored)).parameters).toBeNull();
  });
});

describe('list query', () => {
  it('ignores unknown values and keeps the URL canonical', async () => {
    const { parseListQuery, listUrl } = await import('../../src/ui/testcase-list');
    const params = new URLSearchParams('status=all&category=boundary&drift=true&is_stale=x&target=%20Pay%20&limit=500');
    const q = parseListQuery((k) => params.get(k) ?? undefined);
    expect(q).toEqual({ filters: { category: 'boundary', drift: true, target: 'Pay' }, limit: 20 });
    expect(listUrl('p1', { ...q, cursor: 'c1', limit: 2 })).toBe(
      '/projects/p1/testcases?category=boundary&drift=true&target=Pay&cursor=c1&limit=2',
    );
    expect(listUrl('p1')).toBe('/projects/p1/testcases');
  });
});

// The S-09 / S-11 form logic of the pages (src/ui/testcase-form.ts).
import { describe, expect, it } from 'vitest';
import { editFormPatch } from '../../src/domain/testcase-edit';
import { computeHumanPatch } from '../../src/domain/testcase-rules';
import type { HumanFields } from '../../src/domain/testcase-rules';
import { createTestCaseInput } from '../../src/schemas/testcases';
import {
  ADD_PARAM_INTENT,
  addParamRowValues,
  createPayload,
  editFormValues,
  issuesToErrors,
  parseFormBody,
  textareaRows,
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

describe('addParamRowValues (no-JavaScript 「行を追加」)', () => {
  const body = {
    title: ' T ',
    given: 'g',
    'param_name[]': ['a', '', ''],
    'param_inputs[]': ['{}', '', ' '],
    'param_expected[]': ['e', '', ''],
  };

  it('keeps every submitted row, blank ones included, and does not validate', () => {
    const v = addParamRowValues({ ...body, intent: ADD_PARAM_INTENT });
    expect(v?.title).toBe('T');
    expect(v?.parameters).toEqual([
      { name: 'a', inputs: '{}', expected: 'e' },
      { name: '', inputs: '', expected: '' },
      { name: '', inputs: ' ', expected: '' },
    ]);
  });

  it('is null for a save / create submission (blank rows are then dropped)', () => {
    expect(addParamRowValues(body)).toBeNull();
    expect(addParamRowValues({ ...body, intent: 'other' })).toBeNull();
    expect(parseFormBody(body).parameters).toEqual([{ name: 'a', inputs: '{}', expected: 'e' }]);
  });
});

describe('validateForm', () => {
  it('reports the messages keyed by field and row, naming parameter cells by their labels', () => {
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
      'param-inputs-0': 'パラメータ 1 の入力 (JSON) を入力してください',
      'param-expected-0': 'パラメータ 1 の期待値を入力してください',
      'param-inputs-1': 'パラメータ 2 の入力 (JSON) は正しい JSON 形式で入力してください',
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

describe('edit prefilled from the latest observation (I-08)', () => {
  const observedRows = [{ name: 'obs', inputs: 'raw observed', expected: { code: 409 } }];

  it('rows of the observation survive a save untouched when passed as originals', () => {
    const prefilled = toFormValues({ ...stored, parameters: observedRows });
    const form = parseFormBody(submit(prefilled));
    const originals = [...(stored.parameters ?? []), ...observedRows];
    expect(validateForm(form, originals)).toEqual({});
    expect(editFormValues(form, stored, originals).parameters).toEqual(observedRows);
    // Without them the row would be re-parsed (and its raw inputs rejected as JSON).
    expect(validateForm(form, stored.parameters ?? [])).toHaveProperty('param-inputs-0');
  });
});

describe('textareaRows (I-15)', () => {
  it('one row per line, at least 2', () => {
    expect(textareaRows('')).toBe(2);
    expect(textareaRows('one line')).toBe(2);
    expect(textareaRows('a\nb\nc')).toBe(3);
  });

  it('long lines count their wraps at the narrowest width (full-width characters count double); at most 12', () => {
    // I-33: a 390px layout fits ~22 full-width / ~44 half-width characters per row.
    expect(textareaRows('あ'.repeat(130))).toBe(6);
    expect(textareaRows('x'.repeat(88))).toBe(2);
    expect(textareaRows('x'.repeat(89))).toBe(3);
    expect(textareaRows('a\r\nb\r\nc')).toBe(3);
    expect(textareaRows(Array.from({ length: 30 }, () => 'x').join('\n'))).toBe(12);
  });
});

describe('textarea line breaks (B-08)', () => {
  const multi: HumanFields = { ...stored, given: 'line 1\nline 2', then: 'stored\r\nwith CRLF' };

  it('a CRLF submission of unchanged multi-line steps is a no-op; new text is stored with LF', () => {
    const body = { ...submit(toFormValues(multi)), given: 'line 1\r\nline 2', then: 'stored\r\nwith CRLF' };
    const form = parseFormBody(body);
    expect(form.given).toBe('line 1\nline 2');
    const patch = editFormPatch(multi, editFormValues(form, multi));
    const result = computeHumanPatch({ ...multi, ownership: 'human' }, patch);
    expect(result.ok && Object.keys(result.changes)).toEqual([]);
    const edited = parseFormBody({ ...body, when: 'a\r\nb' });
    expect(editFormPatch(multi, editFormValues(edited, multi)).when).toBe('a\nb');
  });
});

// The S-09 / S-11 test case form as data: parse a submission, validate it, and turn it into the
// create payload or the edit form values (B-08). Pure: shared by the page actions and unit tests.
import type { Scenario } from '../domain/diff';
import type { HumanFields, ParamRow } from '../domain/testcase-rules';
import type { EditFormValues } from '../domain/testcase-edit';
import { CATEGORIES } from '../schemas/enums';
import type { Category } from '../schemas/enums';
import { LIMITS } from '../schemas/limit-values';

/** One parameter row as the form shows it (inputs: JSON text; expected: plain text). */
export interface ParamRowText {
  name: string;
  inputs: string;
  expected: string;
}

export interface TestCaseFormValues {
  title: string;
  target: string;
  category: Category;
  given: string;
  when: string;
  then: string;
  parameters: Array<ParamRowText>;
  tags: Array<string>;
}

/** Field errors keyed like the error elements: `title`, …, `param-inputs-0`, `param-expected-0`, `form`. */
export type TestCaseFormErrors = Record<string, string>;

export function emptyFormValues(): TestCaseFormValues {
  return { title: '', target: '', category: 'normal', given: '', when: '', then: '', parameters: [], tags: [] };
}

const cellText = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? null));

function paramRowText(row: ParamRow): ParamRowText {
  return { name: row.name ?? '', inputs: cellText(row.inputs), expected: cellText(row.expected) };
}

export function tagsOf(metadata: HumanFields['metadata']): Array<string> {
  const tags = metadata?.tags;
  return Array.isArray(tags) ? tags.map(String) : [];
}

/** The edit form's initial values for a stored test case. */
export function toFormValues(tc: HumanFields): TestCaseFormValues {
  return {
    title: tc.title,
    target: tc.target ?? '',
    category: tc.category,
    given: tc.given,
    when: tc.when,
    then: tc.then,
    parameters: (tc.parameters ?? []).map(paramRowText),
    tags: tagsOf(tc.metadata),
  };
}

/**
 * `values` with Given / When / Then / parameters taken from an observation (「観測を基に編集」, I-08); the
 * other fields (title, target, category, tags) stay as they are. Also refills the form when the
 * observation it was filled from was superseded (I-36: the form and its pinned observation agree).
 */
export function withObservedScenario(values: TestCaseFormValues, scenario: Scenario): TestCaseFormValues {
  return {
    ...values,
    given: scenario.given,
    when: scenario.when,
    then: scenario.then,
    parameters: (scenario.parameters ?? []).map(paramRowText),
  };
}

/** A submission's text fields (what `readForm` returns). */
type Body = Readonly<Record<string, string | ReadonlyArray<string>>>;

function all(body: Body, key: string): ReadonlyArray<string> {
  const value = body[key];
  return value === undefined ? [] : typeof value === 'string' ? [value] : value;
}

const one = (body: Body, key: string): string => all(body, key)[0] ?? '';

const isBlankRow = (row: ParamRowText) =>
  row.name.trim() === '' && row.inputs.trim() === '' && row.expected.trim() === '';

/**
 * A submission (`parseBody({ all: true })`). Parameter rows whose three cells are all blank are
 * dropped (the form's spare rows) unless `keepBlankRows`; tags are trimmed, de-duplicated, blanks dropped.
 */
export function parseFormBody(body: Body, options: { keepBlankRows?: boolean } = {}): TestCaseFormValues {
  const names = all(body, 'param_name[]');
  const inputs = all(body, 'param_inputs[]');
  const expecteds = all(body, 'param_expected[]');
  const parameters: Array<ParamRowText> = [];
  for (let i = 0; i < Math.max(names.length, inputs.length, expecteds.length); i++) {
    const row = { name: names[i] ?? '', inputs: inputs[i] ?? '', expected: expecteds[i] ?? '' };
    if (options.keepBlankRows === true || !isBlankRow(row)) {
      parameters.push(row);
    }
  }
  const category = one(body, 'category');
  return {
    title: one(body, 'title').trim(),
    target: one(body, 'target').trim(),
    category: CATEGORIES.find((c) => c === category) ?? 'normal',
    given: lf(one(body, 'given')),
    when: lf(one(body, 'when')),
    then: lf(one(body, 'then')),
    parameters,
    tags: [...new Set(all(body, 'tags[]').map((t) => t.trim()))].filter((t) => t !== ''),
  };
}

/** Browsers submit a textarea's line breaks as CRLF; the stored steps (and observations) use LF. */
const lf = (text: string) => text.replaceAll('\r\n', '\n');

/** A submitted step that only differs from the stored one in its line breaks is the stored one (B-08). */
const keepStep = (submitted: string, stored: string) => (submitted === lf(stored) ? stored : submitted);

/** `intent` of the form's no-JavaScript 「行を追加」 submit button. */
export const ADD_PARAM_INTENT = 'add-param';

/**
 * The values to re-render when the submission is the no-JavaScript 「行を追加」 (nothing is saved):
 * every submitted row is kept, blank ones included, so the form (which always appends one spare
 * row) shows one more empty row than before. `null` for any other submission.
 */
export function addParamRowValues(body: Body): TestCaseFormValues | null {
  return one(body, 'intent') === ADD_PARAM_INTENT ? parseFormBody(body, { keepBlankRows: true }) : null;
}

export const TESTCASE_MSG = {
  titleRequired: 'タイトルを入力してください',
  titleTooLong: `タイトルは${LIMITS.title}文字以内で入力してください`,
  targetTooLong: `対象は${LIMITS.target}文字以内で入力してください`,
  givenRequired: 'Given を入力してください',
  whenRequired: 'When を入力してください',
  thenRequired: 'Then を入力してください',
  stepTooLong: (step: string) => `${step} は${LIMITS.gwt}文字以内で入力してください`,
  // Parameter cells are named as the form labels them (パラメータ n の 入力 (JSON) / 期待値), not by the
  // JSON keys: the same text is the cell's error and its line in the error summary (I-23).
  inputsRequired: (n: number) => `パラメータ ${n} の入力 (JSON) を入力してください`,
  inputsInvalid: (n: number) => `パラメータ ${n} の入力 (JSON) は正しい JSON 形式で入力してください`,
  expectedRequired: (n: number) => `パラメータ ${n} の期待値を入力してください`,
} as const;

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The legacy form rules (parameter cells named by their labels); `originals` rows shown unchanged are always valid. */
export function validateForm(v: TestCaseFormValues, originals: ReadonlyArray<ParamRow> = []) {
  const errors: TestCaseFormErrors = {};
  if (v.title === '') {
    errors.title = TESTCASE_MSG.titleRequired;
  } else if (v.title.length > LIMITS.title) {
    errors.title = TESTCASE_MSG.titleTooLong;
  }
  if (v.target.length > LIMITS.target) {
    errors.target = TESTCASE_MSG.targetTooLong;
  }
  const steps = [
    ['given', 'Given', TESTCASE_MSG.givenRequired],
    ['when', 'When', TESTCASE_MSG.whenRequired],
    ['then', 'Then', TESTCASE_MSG.thenRequired],
  ] as const;
  for (const [field, label, required] of steps) {
    if (v[field].trim() === '') {
      errors[field] = required;
    } else if (v[field].length > LIMITS.gwt) {
      errors[field] = TESTCASE_MSG.stepTooLong(label);
    }
  }
  const unchanged = originals.map(paramRowText);
  v.parameters.forEach((row, i) => {
    if (unchanged.some((o) => sameRow(o, row))) {
      return;
    }
    if (row.inputs.trim() === '') {
      errors[`param-inputs-${i}`] = TESTCASE_MSG.inputsRequired(i + 1);
    } else if (!isJson(row.inputs)) {
      errors[`param-inputs-${i}`] = TESTCASE_MSG.inputsInvalid(i + 1);
    }
    if (row.expected.trim() === '') {
      errors[`param-expected-${i}`] = TESTCASE_MSG.expectedRequired(i + 1);
    }
  });
  return errors;
}

const sameRow = (a: ParamRowText, b: ParamRowText) =>
  a.name === b.name && a.inputs === b.inputs && a.expected === b.expected;

/**
 * Stored parameter rows. A row whose text equals one of `originals` (as the edit form showed it) is
 * that original row, untouched: a non-string `expected` or a string `inputs` survives a save (B-08).
 * Other rows: trimmed name (omitted when blank), inputs parsed as JSON, expected as text. Call only
 * on values that passed `validateForm`.
 */
export function toParameters(
  rows: ReadonlyArray<ParamRowText>,
  originals: ReadonlyArray<ParamRow> = [],
): Array<ParamRow> {
  const unused = originals.map((row) => ({ row, text: paramRowText(row) }));
  return rows.map((text) => {
    const index = unused.findIndex((o) => sameRow(o.text, text));
    if (index >= 0) {
      const [match] = unused.splice(index, 1);
      if (match) {
        return match.row;
      }
    }
    const name = text.name.trim();
    return { ...(name !== '' && { name }), inputs: JSON.parse(text.inputs) as unknown, expected: text.expected };
  });
}

/** Input of `createTestCaseInput` (status is always draft on create). */
export function createPayload(v: TestCaseFormValues) {
  return {
    title: v.title,
    ...(v.target !== '' && { target: v.target }),
    category: v.category,
    given: v.given,
    when: v.when,
    then: v.then,
    ...(v.parameters.length > 0 && { parameters: toParameters(v.parameters) }),
    ...(v.tags.length > 0 && { metadata: { tags: v.tags } }),
    status: 'draft' as const,
  };
}

/**
 * What `editFormPatch` needs: the form's fields, the columns the form does not show kept as stored.
 * `originals`: the parameter rows the form was filled with (default: the stored ones; 「観測を基に編集」
 * passes the observation's too), which survive a save untouched (see `toParameters`).
 */
export function editFormValues(
  v: TestCaseFormValues,
  current: HumanFields,
  originals: ReadonlyArray<ParamRow> = current.parameters ?? [],
): EditFormValues {
  // The form trims title and target: an untouched value with stored surrounding spaces stays as stored.
  const target = v.target === '' ? null : v.target;
  return {
    title: v.title === current.title.trim() ? current.title : v.title,
    target: target !== null && target === current.target?.trim() ? current.target : target,
    category: v.category,
    given: keepStep(v.given, current.given),
    when: keepStep(v.when, current.when),
    then: keepStep(v.then, current.then),
    parameters: v.parameters.length > 0 ? toParameters(v.parameters, originals) : null,
    status: current.status,
    confidence: current.confidence,
    tags: v.tags,
  };
}

const FIELD_KEYS = new Set(['title', 'target', 'category', 'given', 'when', 'then']);

/** Schema issues (e.g. the parameters / metadata byte limits) as form errors. */
export function issuesToErrors(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>) {
  const errors: TestCaseFormErrors = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? '');
    const target = FIELD_KEYS.has(key) ? key : 'form';
    errors[target] ??= issue.message;
  }
  return errors;
}

/** Rows a step textarea shows at most before it scrolls. */
const MAX_TEXTAREA_ROWS = 12;
/**
 * Width units per visual row assumed for wrapping: the narrowest layout (a 390px phone) fits about 44
 * half-width characters, i.e. 22 full-width (CJK) ones. Wider layouts get spare rows rather than a
 * clipped text (I-33); where supported, CSS `field-sizing: content` sizes the field to its text anyway.
 */
const UNITS_PER_ROW = 44;

/** Display width of a character: 2 for full-width scripts (CJK, kana, full-width forms), else 1. */
const charUnits = (char: string): number => ((char.codePointAt(0) ?? 0) >= 0x2e_80 ? 2 : 1);

/**
 * Rows of a Given / When / Then textarea sized to its text (I-15): one per line, long lines counted by
 * how often they wrap at the narrowest width, at least 2 and at most 12 (then it scrolls).
 */
export function textareaRows(text: string): number {
  let rows = 0;
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    let units = 0;
    for (const char of line) {
      units += charUnits(char);
    }
    rows += Math.max(1, Math.ceil(units / UNITS_PER_ROW));
  }
  return Math.min(MAX_TEXTAREA_ROWS, Math.max(2, rows));
}

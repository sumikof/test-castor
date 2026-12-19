// The S-09 / S-11 test case fields, grouped into sections: 基本 (title, target, category), ステップ
// (Given/When/Then), パラメータ (rows) and メタデータ (tags).
//
// Always: the existing rows plus one spare empty row. Without JavaScript, 「行を追加」 submits the form
// with intent=add-param (the action re-renders it with one more empty row, saving nothing), and
// the tag input submits its text as a tag. With JavaScript: rows are added / removed and tags become
// chips (Enter or the add button).
import { useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { CATEGORIES } from '../../schemas/enums';
import { LIMITS } from '../../schemas/limit-values';
import { CATEGORY_LABEL } from '../format';
import type { ParamRowText, TestCaseFormErrors, TestCaseFormValues } from '../testcase-form';
import { ADD_PARAM_INTENT, TESTCASE_MSG, textareaRows } from '../testcase-form';
import { RuledInput, SelectField, TextAreaField, TextField } from './fields';
import { useHydrated } from './hydrated';

const CATEGORY_OPTIONS = CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }));

/** One titled group of the form (a fieldset whose legend reads as the section heading). */
function FormSection(props: { title: string; hint?: string; testId?: string; children: ReactNode }) {
  return (
    <fieldset className="form-section" data-testid={props.testId}>
      <legend className="form-section-title">{props.title}</legend>
      {props.hint && <p className="hint form-section-hint">{props.hint}</p>}
      <div className="form-section-body">{props.children}</div>
    </fieldset>
  );
}

function ParamRowFields(props: {
  prefix: string;
  index: number;
  row: ParamRowText;
  errors: TestCaseFormErrors;
  onRemove?: () => void;
}) {
  const { prefix, index, row, errors } = props;
  const n = index + 1;
  const inputsError = `${prefix}error-param-inputs-${index}`;
  const expectedError = `${prefix}error-param-expected-${index}`;
  // With JavaScript the cells are checked on blur with the server's rules and messages (I-44): a filled
  // row needs inputs (valid JSON) and an expected value. A rendered row the server did not flag (a stored
  // row, or a valid row of a re-render) is valid while unchanged: the edit action keeps stored rows as
  // they are, even a string input that is not JSON text (B-08).
  const accepted =
    (row.name.trim() !== '' || row.inputs.trim() !== '' || row.expected.trim() !== '') &&
    errors[`param-inputs-${index}`] === undefined &&
    errors[`param-expected-${index}`] === undefined;
  return (
    <div
      className="param-row"
      role="group"
      aria-label={`パラメータ ${n}`}
      data-rule-group=""
      data-testid={`${prefix}param-row-${index}`}
    >
      <div className="field param-cell" data-label="名前（任意）">
        <input
          type="text"
          id={`${prefix}param-name-${index}`}
          name="param_name[]"
          defaultValue={row.name}
          maxLength={LIMITS.name}
          placeholder="例: expired"
          aria-label={`名前 ${n}`}
          data-testid={`${prefix}param-name-${index}`}
        />
      </div>
      <div className="field param-cell" data-label="入力 (JSON)">
        <RuledInput
          id={`${prefix}param-inputs-${index}`}
          name="param_inputs[]"
          errorId={inputsError}
          ariaLabel={`入力 (JSON) ${n}`}
          defaultValue={row.inputs}
          placeholder='{"age": -1}'
          className="param-json"
          error={errors[`param-inputs-${index}`]}
          acceptOriginal={accepted}
          rules={{ requiredInGroup: TESTCASE_MSG.inputsRequired(n), json: TESTCASE_MSG.inputsInvalid(n) }}
        />
      </div>
      <div className="field param-cell" data-label="期待値">
        <RuledInput
          id={`${prefix}param-expected-${index}`}
          name="param_expected[]"
          errorId={expectedError}
          ariaLabel={`期待値 ${n}`}
          defaultValue={row.expected}
          placeholder="例: エラー"
          error={errors[`param-expected-${index}`]}
          acceptOriginal={accepted}
          rules={{ requiredInGroup: TESTCASE_MSG.expectedRequired(n) }}
        />
      </div>
      <div className="param-cell param-cell-action">
        {props.onRemove && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={props.onRemove}
            aria-label={`パラメータ ${n} を削除`}
            data-testid={`${prefix}btn-param-remove-${index}`}
          >
            削除
          </button>
        )}
      </div>
    </div>
  );
}

const EMPTY_ROW: ParamRowText = { name: '', inputs: '', expected: '' };

function ParametersSection({
  prefix,
  rows,
  errors,
}: {
  prefix: string;
  rows: Array<ParamRowText>;
  errors: TestCaseFormErrors;
}) {
  const hydrated = useHydrated();
  // The given rows plus one spare empty row (blank rows are ignored on submit), so a row can be
  // filled in without JavaScript.
  const initial = [...rows, EMPTY_ROW];
  const nextKey = useRef(initial.length);
  const [items, setItems] = useState(() => initial.map((row, key) => ({ key, row })));
  const add = () => setItems((list) => [...list, { key: nextKey.current++, row: EMPTY_ROW }]);
  const remove = (key: number) => setItems((list) => list.filter((item) => item.key !== key));
  return (
    <FormSection
      title="パラメータ（任意）"
      hint="行ごとに 1 つの例。入力は JSON、期待値はテキストで書きます。空の行は保存されません。"
      testId={`${prefix}section-parameters`}
    >
      <div className="param-rows">
        {items.length > 0 && (
          <div className="param-row param-head" aria-hidden="true">
            <span>名前（任意）</span>
            <span>入力 (JSON)</span>
            <span>期待値</span>
            <span />
          </div>
        )}
        {items.map((item, i) => (
          // Errors are positional (the server numbers the submitted rows), so they stay with the
          // rows only until the list changes.
          <ParamRowFields
            key={item.key}
            prefix={prefix}
            index={i}
            row={item.row}
            errors={items.length === initial.length ? errors : {}}
            onRemove={hydrated ? () => remove(item.key) : undefined}
          />
        ))}
      </div>
      <div className="btn-row">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={add}
          hidden={!hydrated}
          data-testid={`${prefix}btn-param-add`}
        >
          + 行を追加
        </button>
        {/* Without JavaScript: the action re-renders the form with one more empty row, saving nothing. */}
        {!hydrated && (
          <button
            type="submit"
            name="intent"
            value={ADD_PARAM_INTENT}
            className="btn btn-secondary"
            data-testid={`${prefix}btn-param-add-nojs`}
          >
            + 行を追加
          </button>
        )}
      </div>
    </FormSection>
  );
}

function TagsSection({ prefix, tags }: { prefix: string; tags: Array<string> }) {
  const hydrated = useHydrated();
  const [chips, setChips] = useState(tags);
  const input = useRef<HTMLInputElement | null>(null);
  const addFromInput = () => {
    const el = input.current;
    const value = el?.value.trim() ?? '';
    if (el && value !== '') {
      setChips((list) => (list.includes(value) ? list : [...list, value]));
      el.value = '';
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      addFromInput();
    }
  };
  return (
    <FormSection title="メタデータ（任意）" testId={`${prefix}section-metadata`}>
      <div className="field">
        <label htmlFor={`${prefix}input-tags`}>タグ</label>
        {chips.length > 0 && (
          <div className="tag-list">
            {chips.map((value) => (
              <span key={value} className="tag tag-removable" data-testid={`${prefix}tag-${value}`}>
                {value}
                <button
                  type="button"
                  className="tag-remove"
                  aria-label={`タグ ${value} を削除`}
                  onClick={() => setChips((list) => list.filter((t) => t !== value))}
                >
                  ×
                </button>
                <input type="hidden" name="tags[]" value={value} />
              </span>
            ))}
          </div>
        )}
        <div className="tag-input-row">
          {/* Named so that, without JavaScript, the typed text is submitted as a tag. */}
          <input
            ref={input}
            id={`${prefix}input-tags`}
            type="text"
            name="tags[]"
            placeholder="タグを入力して Enter"
            onKeyDown={onKeyDown}
            data-testid={`${prefix}input-tags`}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={addFromInput}
            hidden={!hydrated}
            data-testid={`${prefix}btn-tag-add`}
          >
            + 追加
          </button>
        </div>
      </div>
    </FormSection>
  );
}

/** All fields of the form; `prefix` is '' (create) or 'edit-' (edit), as in the legacy test ids. */
export function TestCaseFields({
  prefix,
  values,
  errors,
}: {
  prefix: string;
  values: TestCaseFormValues;
  errors: TestCaseFormErrors;
}) {
  const step = (field: 'given' | 'when' | 'then', label: string, required: string) => (
    <TextAreaField
      id={`${prefix}textarea-${field}`}
      errorId={`${prefix}error-${field}`}
      name={field}
      label={label}
      defaultValue={values[field]}
      rows={textareaRows(values[field])}
      required
      maxLength={LIMITS.gwt}
      error={errors[field]}
      rules={{ required }}
    />
  );
  const hydrated = useHydrated();
  return (
    <div className="form-sections">
      {/* Enter in a field submits the form's first submit button: until hydration that would be the
          no-JavaScript 「行を追加」, so a plain (save) submit button comes first, out of sight. */}
      {!hydrated && (
        <button type="submit" className="visually-hidden" tabIndex={-1} aria-hidden="true">
          送信
        </button>
      )}
      <FormSection title="基本">
        <TextField
          id={`${prefix}input-title`}
          errorId={`${prefix}error-title`}
          name="title"
          label="タイトル"
          defaultValue={values.title}
          required
          maxLength={LIMITS.title}
          error={errors.title}
          rules={{ required: TESTCASE_MSG.titleRequired }}
        />
        <div className="form-grid form-grid-target">
          <TextField
            id={`${prefix}input-target`}
            errorId={`${prefix}error-target`}
            name="target"
            label="対象"
            defaultValue={values.target}
            maxLength={LIMITS.target}
            error={errors.target}
            hint={{ testId: `${prefix}hint-target`, text: '例: com.example.PaymentService#charge' }}
          />
          <SelectField
            id={`${prefix}select-category`}
            errorId={`${prefix}error-category`}
            name="category"
            label="カテゴリ"
            options={CATEGORY_OPTIONS}
            defaultValue={values.category}
            error={errors.category}
          />
        </div>
      </FormSection>
      <FormSection title="ステップ">
        {step('given', 'Given（事前条件）', TESTCASE_MSG.givenRequired)}
        {step('when', 'When（操作）', TESTCASE_MSG.whenRequired)}
        {step('then', 'Then（期待結果）', TESTCASE_MSG.thenRequired)}
      </FormSection>
      <ParametersSection prefix={prefix} rows={values.parameters} errors={errors} />
      <TagsSection prefix={prefix} tags={values.tags} />
    </div>
  );
}

// The S-09 / S-11 test case fields: title, target, category, Given/When/Then, parameter rows, tags.
//
// Without JavaScript: the existing rows plus one spare row (inside <noscript>) can be filled in, and
// the tag input submits its text as a tag. With JavaScript: rows are added / removed and tags become
// chips (Enter or the add button).
import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { CATEGORIES } from '../../schemas/enums';
import { LIMITS } from '../../schemas/limit-values';
import { CATEGORY_LABEL } from '../format';
import type { ParamRowText, TestCaseFormErrors, TestCaseFormValues } from '../testcase-form';
import { TESTCASE_MSG } from '../testcase-form';
import { FieldError, SelectField, TextAreaField, TextField } from './fields';
import { useHydrated } from './hydrated';

const CATEGORY_OPTIONS = CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }));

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
  return (
    <div className="param-row" role="group" aria-label={`パラメータ ${n}`} data-testid={`${prefix}param-row-${index}`}>
      <div className="param-cell">
        <input
          type="text"
          name="param_name[]"
          defaultValue={row.name}
          maxLength={LIMITS.name}
          placeholder="name"
          aria-label={`name ${n}`}
          data-testid={`${prefix}param-name-${index}`}
        />
      </div>
      <div className="param-cell">
        <input
          type="text"
          name="param_inputs[]"
          defaultValue={row.inputs}
          placeholder='{"age": -1}'
          aria-label={`inputs ${n}`}
          aria-describedby={inputsError}
          aria-invalid={errors[`param-inputs-${index}`] ? true : undefined}
          data-testid={`${prefix}param-inputs-${index}`}
        />
        <FieldError id={inputsError} message={errors[`param-inputs-${index}`]} />
      </div>
      <div className="param-cell">
        <input
          type="text"
          name="param_expected[]"
          defaultValue={row.expected}
          placeholder="エラー"
          aria-label={`expected ${n}`}
          aria-describedby={expectedError}
          aria-invalid={errors[`param-expected-${index}`] ? true : undefined}
          data-testid={`${prefix}param-expected-${index}`}
        />
        <FieldError id={expectedError} message={errors[`param-expected-${index}`]} />
      </div>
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
  const nextKey = useRef(rows.length);
  const [items, setItems] = useState(() => rows.map((row, key) => ({ key, row })));
  const add = () => setItems((list) => [...list, { key: nextKey.current++, row: EMPTY_ROW }]);
  const remove = (key: number) => setItems((list) => list.filter((item) => item.key !== key));
  return (
    <fieldset className="section" data-testid={`${prefix}section-parameters`}>
      <legend>パラメータ(任意)</legend>
      {items.length > 0 && (
        <div className="param-head" aria-hidden="true">
          <span>name</span>
          <span>inputs (JSON)</span>
          <span>expected</span>
        </div>
      )}
      <div className="param-rows">
        {items.map((item, i) => (
          // Errors are positional (the server numbers the submitted rows), so they stay with the
          // rows only until the list changes.
          <ParamRowFields
            key={item.key}
            prefix={prefix}
            index={i}
            row={item.row}
            errors={items.length === rows.length ? errors : {}}
            onRemove={() => remove(item.key)}
          />
        ))}
        <noscript>
          <ParamRowFields prefix={prefix} index={items.length} row={EMPTY_ROW} errors={{}} />
        </noscript>
      </div>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={add}
        hidden={!hydrated}
        data-testid={`${prefix}btn-param-add`}
      >
        + 行を追加
      </button>
    </fieldset>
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
    <fieldset className="section" data-testid={`${prefix}section-metadata`}>
      <legend>メタデータ(任意)</legend>
      <div className="tag-editor">
        {chips.map((value) => (
          <span key={value} className="tag-chip badge" data-testid={`${prefix}tag-${value}`}>
            {value}
            <button
              type="button"
              aria-label={`タグ ${value} を削除`}
              onClick={() => setChips((list) => list.filter((t) => t !== value))}
            >
              ×
            </button>
            <input type="hidden" name="tags[]" value={value} />
          </span>
        ))}
        <span className="tag-input-row">
          <label htmlFor={`${prefix}input-tags`} className="visually-hidden">
            タグ
          </label>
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
        </span>
      </div>
    </fieldset>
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
      required
      maxLength={LIMITS.gwt}
      error={errors[field]}
      rules={{ required }}
    />
  );
  return (
    <>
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
      {step('given', 'Given(事前条件)', TESTCASE_MSG.givenRequired)}
      {step('when', 'When(操作)', TESTCASE_MSG.whenRequired)}
      {step('then', 'Then(期待結果)', TESTCASE_MSG.thenRequired)}
      <ParametersSection prefix={prefix} rows={values.parameters} errors={errors} />
      <TagsSection prefix={prefix} tags={values.tags} />
    </>
  );
}

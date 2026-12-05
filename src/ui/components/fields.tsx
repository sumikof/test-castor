// Form fields with server-side errors (from Void's ErrorsContext) and optional client-side checks.
//
// Client-side validation is purely additive: the SSR markup is a plain form (`noValidate`, nothing
// disabled), so without JavaScript the server validates. With JavaScript a field shows its message
// on blur (and live once touched), and `ValidatedForm` blocks a submit while any field is invalid.
// Rules live in data attributes, so the form and its fields share one definition.
import { ErrorsContext } from '@void/react';
import { useContext, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { replayEarlyChange } from './hydrated';

type Control = HTMLInputElement | HTMLTextAreaElement;

const VALIDATE_EVENT = 'tms:validate';

/** Client messages per rule, carried on the control as `data-err-*` attributes. */
export interface ClientRules {
  required?: string;
  /** `type="email"`/`"url"` mismatch. */
  type?: string;
  tooShort?: string;
  tooLong?: string;
  /** Must equal the value of the control with this id. */
  match?: { id: string; message: string };
}

function ruleAttributes(rules: ClientRules | undefined) {
  return {
    'data-err-required': rules?.required,
    'data-err-type': rules?.type,
    'data-err-tooshort': rules?.tooShort,
    'data-err-toolong': rules?.tooLong,
    'data-match': rules?.match?.id,
    'data-err-match': rules?.match?.message,
  };
}

/** The first failing rule's message for a control, or '' when it is valid. */
export function clientMessage(el: Control): string {
  const d = el.dataset;
  const value = el.value;
  if (d.errRequired !== undefined && value.trim() === '') {
    return d.errRequired;
  }
  if (d.errType !== undefined && value !== '' && el.validity.typeMismatch) {
    return d.errType;
  }
  if (d.errTooshort !== undefined && value !== '' && el.minLength > 0 && value.length < el.minLength) {
    return d.errTooshort;
  }
  if (d.errToolong !== undefined && el.maxLength > 0 && value.length > el.maxLength) {
    return d.errToolong;
  }
  if (d.match !== undefined && d.errMatch !== undefined && value !== '') {
    const other = el.ownerDocument.getElementById(d.match);
    if (other && isControl(other) && other.value !== value) {
      return d.errMatch;
    }
  }
  return '';
}

function isControl(el: Element): el is Control {
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
}

function hasRules(el: Element): el is Control {
  return isControl(el) && Object.keys(el.dataset).some((k) => k.startsWith('err'));
}

/**
 * Client message state of one control: null until touched (then the server error shows),
 * afterwards the live client message.
 */
function useClientMessage(onValue?: (value: string) => void) {
  const [el, setEl] = useState<Control | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!el) {
      return undefined;
    }
    const validate = () => setMessage(clientMessage(el));
    el.addEventListener(VALIDATE_EVENT, validate);
    // Edited before hydration (and already left): check it now, as its blur happened too early.
    if (el.value !== el.defaultValue && el.ownerDocument.activeElement !== el) {
      el.dispatchEvent(new Event(VALIDATE_EVENT));
    }
    return () => el.removeEventListener(VALIDATE_EVENT, validate);
  }, [el]);
  return {
    ref: setEl,
    message,
    onBlur: (e: { currentTarget: Control }) => setMessage(clientMessage(e.currentTarget)),
    onInput: (e: { currentTarget: Control }) => {
      onValue?.(e.currentTarget.value);
      if (message !== null) {
        setMessage(clientMessage(e.currentTarget));
      }
    },
  };
}

/** Server-side field errors of the current action (empty object without errors). */
export function useFieldErrors(): Record<string, string> {
  return useContext(ErrorsContext) ?? {};
}

export function FieldError({ id, message }: { id: string; message: string | undefined }) {
  return (
    <p id={id} data-testid={id} className="field-error" aria-live="polite">
      {message ?? ''}
    </p>
  );
}

interface BaseFieldProps {
  /** Element id and data-testid of the control; the error element is `${errorId ?? id + '-error'}`. */
  id: string;
  name: string;
  label: string;
  labelTestId?: string;
  errorId?: string;
  /** Server error (from ErrorsContext); hidden once the user edits the field. */
  error?: string | undefined;
  defaultValue?: string;
  rules?: ClientRules;
  required?: boolean;
  maxLength?: number;
  minLength?: number;
  placeholder?: string;
  hint?: { testId: string; text: ReactNode };
  disabled?: boolean;
}

export function TextField(
  props: BaseFieldProps & {
    type?: 'text' | 'email' | 'password' | 'url';
    autoComplete?: string;
    /** Called with the value on every input (client-side niceties only). */
    onValueChange?: (value: string) => void;
  },
) {
  const errorId = props.errorId ?? `${props.id}-error`;
  const client = useClientMessage(props.onValueChange);
  return (
    <div className="field">
      <label htmlFor={props.id} data-testid={props.labelTestId}>
        {props.label}
      </label>
      <input
        ref={client.ref}
        id={props.id}
        name={props.name}
        type={props.type ?? 'text'}
        defaultValue={props.defaultValue}
        required={props.required}
        maxLength={props.maxLength}
        minLength={props.minLength}
        placeholder={props.placeholder}
        autoComplete={props.autoComplete}
        disabled={props.disabled}
        data-testid={props.id}
        aria-describedby={errorId}
        aria-invalid={(client.message ?? props.error) ? true : undefined}
        onBlur={client.onBlur}
        onInput={client.onInput}
        {...ruleAttributes(props.rules)}
      />
      {props.hint && (
        <p data-testid={props.hint.testId} className="hint">
          {props.hint.text}
        </p>
      )}
      <FieldError id={errorId} message={client.message ?? props.error} />
    </div>
  );
}

export function TextAreaField(props: BaseFieldProps & { rows?: number }) {
  const errorId = props.errorId ?? `${props.id}-error`;
  const client = useClientMessage();
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <textarea
        ref={client.ref}
        id={props.id}
        name={props.name}
        rows={props.rows ?? 3}
        defaultValue={props.defaultValue}
        required={props.required}
        maxLength={props.maxLength}
        data-testid={props.id}
        aria-describedby={errorId}
        aria-invalid={(client.message ?? props.error) ? true : undefined}
        onBlur={client.onBlur}
        onInput={client.onInput}
        {...ruleAttributes(props.rules)}
      />
      <FieldError id={errorId} message={client.message ?? props.error} />
    </div>
  );
}

export function SelectField<V extends string>(props: {
  id: string;
  name: string;
  label: string;
  options: ReadonlyArray<{ value: V; label: string }>;
  defaultValue?: V;
  error?: string | undefined;
  errorId?: string;
  disabled?: boolean;
  title?: string;
  onChange?: (value: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <select
        id={props.id}
        name={props.name}
        data-testid={props.id}
        defaultValue={props.defaultValue}
        disabled={props.disabled}
        title={props.title}
        ref={props.onChange ? replayEarlyChange : undefined}
        onChange={props.onChange && ((e) => props.onChange?.(e.currentTarget.value))}
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {props.children}
      {props.errorId && <FieldError id={props.errorId} message={props.error} />}
    </div>
  );
}

/**
 * A plain POST form (works without JavaScript). With JavaScript, a submit is blocked while any
 * control with client rules is invalid, and every such control shows its message.
 */
function blockInvalidSubmit(e: FormEvent<HTMLFormElement>) {
  let ok = true;
  for (const el of Array.from(e.currentTarget.elements)) {
    if (hasRules(el) && !el.disabled) {
      el.dispatchEvent(new Event(VALIDATE_EVENT));
      if (clientMessage(el) !== '') {
        ok = false;
      }
    }
  }
  if (!ok) {
    e.preventDefault();
  }
}

/**
 * A form re-rendered by its failed action (validation error, conflict) sits at `?<action>`; once
 * hydrated, show the page's own URL again so a reload is a plain GET rather than a resubmission.
 * GET URLs never carry an action name, so the parameter is only ever the one the POST added.
 */
function dropActionQuery(action: string) {
  const name = action.startsWith('?') ? action.slice(1) : '';
  const url = new URL(window.location.href);
  if (name !== '' && url.searchParams.get(name) === '') {
    url.searchParams.delete(name);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
}

export function ValidatedForm(props: { action: string; testId: string; children: ReactNode; className?: string }) {
  useEffect(() => dropActionQuery(props.action), [props.action]);
  return (
    <form
      method="post"
      action={props.action}
      noValidate
      data-testid={props.testId}
      className={props.className}
      onSubmit={blockInvalidSubmit}
    >
      {props.children}
    </form>
  );
}

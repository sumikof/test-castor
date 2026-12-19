// Form fields with server-side errors (from Void's ErrorsContext) and optional client-side checks.
//
// Client-side validation is purely additive: the SSR markup is a plain form (`noValidate`, nothing
// disabled), so without JavaScript the server validates. With JavaScript a field shows its message
// on blur (and live once touched), and `ValidatedForm` blocks a submit while any field is invalid.
// Rules live in data attributes, so the form and its fields share one definition.
import { ErrorsContext } from '@void/react';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, MouseEvent, ReactNode } from 'react';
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
  /** A non-blank value must parse as JSON (`JSON.parse`, the server's rule for parameter inputs). */
  json?: string;
  /** Required once another text control of the enclosing `[data-rule-group]` is filled (a parameter row). */
  requiredInGroup?: string;
}

function ruleAttributes(rules: ClientRules | undefined) {
  return {
    'data-err-required': rules?.required,
    'data-err-type': rules?.type,
    'data-err-tooshort': rules?.tooShort,
    'data-err-toolong': rules?.tooLong,
    'data-match': rules?.match?.id,
    'data-err-match': rules?.match?.message,
    'data-err-json': rules?.json,
    'data-err-ingroup': rules?.requiredInGroup,
  };
}

function parsesAsJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** Whether another text control of the element's `[data-rule-group]` has a non-blank value. */
function groupFilled(el: Control): boolean {
  const group = el.closest('[data-rule-group]');
  return group
    ? Array.from(group.querySelectorAll<Control>('input[type="text"], textarea')).some(
        (other) => other !== el && other.value.trim() !== '',
      )
    : false;
}

/** The first failing rule's message for a control, or '' when it is valid. */
function clientMessage(el: Control): string {
  const d = el.dataset;
  const value = el.value;
  // A value the server accepted as it is (e.g. an unchanged stored parameter row) stays valid.
  if (d.acceptOriginal !== undefined && value === el.defaultValue) {
    return '';
  }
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
  if (d.errIngroup !== undefined && value.trim() === '' && groupFilled(el)) {
    return d.errIngroup;
  }
  if (d.errJson !== undefined && value.trim() !== '' && !parsesAsJson(value)) {
    return d.errJson;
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
  const onValueRef = useRef(onValue);
  useEffect(() => {
    onValueRef.current = onValue;
  }, [onValue]);
  useEffect(() => {
    if (!el) {
      return undefined;
    }
    const validate = () => setMessage(clientMessage(el));
    el.addEventListener(VALIDATE_EVENT, validate);
    // Edited before hydration (and already left): check it now, as its blur happened too early.
    if (el.value !== el.defaultValue) {
      // Typed before hydration: report the value too (e.g. a password policy indicator).
      onValueRef.current?.(el.value);
      if (el.ownerDocument.activeElement !== el) {
        el.dispatchEvent(new Event(VALIDATE_EVENT));
      }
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

/** The field label; a required field gets a visual marker (assistive tech reads `required` on the control). */
function FieldLabel(props: { htmlFor: string; label: string; required?: boolean; testId?: string }) {
  return (
    <label htmlFor={props.htmlFor} data-testid={props.testId}>
      {props.label}
      {props.required && (
        <span className="field-required" aria-hidden="true">
          *
        </span>
      )}
    </label>
  );
}

interface FieldHintProps {
  testId: string;
  text: ReactNode;
  /** Extra class (e.g. a met / unmet state). */
  className?: string;
}

/** Hint under a control; its id joins the control's `aria-describedby`. */
function FieldHint({ id, hint }: { id: string; hint: FieldHintProps | undefined }) {
  if (!hint) {
    return null;
  }
  return (
    <p id={id} data-testid={hint.testId} className={hint.className ? `hint ${hint.className}` : 'hint'}>
      {hint.text}
    </p>
  );
}

function describedBy(...ids: Array<string | false | undefined>): string | undefined {
  const list = ids.filter((v): v is string => typeof v === 'string' && v !== '');
  return list.length > 0 ? list.join(' ') : undefined;
}

function FieldError({ id, message }: { id: string; message: string | undefined }) {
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
  hint?: FieldHintProps;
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
  const hintId = `${props.id}-hint`;
  const client = useClientMessage(props.onValueChange);
  return (
    <div className="field">
      <FieldLabel htmlFor={props.id} label={props.label} required={props.required} testId={props.labelTestId} />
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
        aria-describedby={describedBy(props.hint && hintId, errorId)}
        aria-invalid={(client.message ?? props.error) ? true : undefined}
        onBlur={client.onBlur}
        onInput={client.onInput}
        {...ruleAttributes(props.rules)}
      />
      <FieldHint id={hintId} hint={props.hint} />
      <FieldError id={errorId} message={client.message ?? props.error} />
    </div>
  );
}

export function TextAreaField(props: BaseFieldProps & { rows?: number }) {
  const errorId = props.errorId ?? `${props.id}-error`;
  const hintId = `${props.id}-hint`;
  const client = useClientMessage();
  return (
    <div className="field">
      <FieldLabel htmlFor={props.id} label={props.label} required={props.required} testId={props.labelTestId} />
      <textarea
        ref={client.ref}
        id={props.id}
        name={props.name}
        rows={props.rows ?? 3}
        defaultValue={props.defaultValue}
        required={props.required}
        maxLength={props.maxLength}
        data-testid={props.id}
        aria-describedby={describedBy(props.hint && hintId, errorId)}
        aria-invalid={(client.message ?? props.error) ? true : undefined}
        onBlur={client.onBlur}
        onInput={client.onInput}
        {...ruleAttributes(props.rules)}
      />
      <FieldHint id={hintId} hint={props.hint} />
      <FieldError id={errorId} message={client.message ?? props.error} />
    </div>
  );
}

/**
 * A bare text input with client rules and its error element, for a control labelled by `aria-label`
 * (a parameter row's cell). `acceptOriginal`: the rendered value already passed the server's rules, so
 * it is not flagged while unchanged (a stored row the server keeps as it is).
 */
export function RuledInput(props: {
  id: string;
  name: string;
  errorId: string;
  ariaLabel: string;
  defaultValue: string;
  rules: ClientRules;
  error?: string | undefined;
  acceptOriginal?: boolean;
  placeholder?: string;
  className?: string;
  maxLength?: number;
}) {
  const client = useClientMessage();
  const message = client.message ?? props.error;
  return (
    <>
      <input
        ref={client.ref}
        type="text"
        id={props.id}
        name={props.name}
        defaultValue={props.defaultValue}
        placeholder={props.placeholder}
        className={props.className}
        maxLength={props.maxLength}
        aria-label={props.ariaLabel}
        aria-describedby={props.errorId}
        aria-invalid={message ? true : undefined}
        data-testid={props.id}
        data-accept-original={props.acceptOriginal ? '' : undefined}
        onBlur={client.onBlur}
        onInput={client.onInput}
        {...ruleAttributes(props.rules)}
      />
      <FieldError id={props.errorId} message={message} />
    </>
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
  /** Shows the required marker (a select always has a value; the server still validates). */
  required?: boolean;
  title?: string;
  /** Text under the control. */
  hint?: FieldHintProps;
  onChange?: (value: string) => void;
  /** Extra content after the control and its hint (e.g. a warning that follows the selection). */
  children?: ReactNode;
}) {
  const hintId = `${props.id}-hint`;
  return (
    <div className="field">
      <FieldLabel htmlFor={props.id} label={props.label} required={props.required} />
      <select
        id={props.id}
        name={props.name}
        data-testid={props.id}
        defaultValue={props.defaultValue}
        disabled={props.disabled}
        required={props.required}
        aria-describedby={describedBy(props.hint && hintId, props.errorId)}
        aria-invalid={props.error ? true : undefined}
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
      <FieldHint id={hintId} hint={props.hint} />
      {props.children}
      {props.errorId && <FieldError id={props.errorId} message={props.error} />}
    </div>
  );
}

/** Move focus to a control and bring it to the middle of the viewport (it may be far above the button). */
function focusControl(el: HTMLElement) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'center' });
}

/**
 * A plain POST form (works without JavaScript). With JavaScript, a submit is blocked while any
 * control with client rules is invalid, every such control shows its message, and focus moves to the
 * first invalid control (WCAG 3.3.1: the error is where the user is, not off screen).
 */
function blockInvalidSubmit(e: FormEvent<HTMLFormElement>) {
  let firstInvalid: Control | null = null;
  for (const el of Array.from(e.currentTarget.elements)) {
    if (hasRules(el) && !el.disabled) {
      el.dispatchEvent(new Event(VALIDATE_EVENT));
      if (clientMessage(el) !== '') {
        firstInvalid ??= el;
      }
    }
  }
  if (firstInvalid) {
    e.preventDefault();
    focusControl(firstInvalid);
  }
}

/**
 * The control a server error belongs to: the form control named like the error key, else the control
 * whose error element (`aria-describedby`) shows that message. Null when none is found.
 */
function controlFor(form: HTMLFormElement, key: string, message: string): HTMLElement | null {
  const named = form.querySelector<HTMLElement>(`[name="${CSS.escape(key)}"][id]:not([type="hidden"])`);
  if (named) {
    return named;
  }
  for (const error of Array.from(form.querySelectorAll<HTMLElement>('.field-error[id]'))) {
    if (error.textContent?.trim() === message) {
      const control = form.querySelector<HTMLElement>(`[aria-describedby~="${CSS.escape(error.id)}"]`);
      if (control?.id) {
        return control;
      }
    }
  }
  return null;
}

/** Error summary link: focus the field instead of following the fragment. */
function jumpToField(e: MouseEvent<HTMLAnchorElement>, key: string, message: string) {
  e.preventDefault();
  const form = e.currentTarget.closest('form');
  const control = form && controlFor(form, key, message);
  if (control) {
    focusControl(control);
  }
}

/**
 * Summary of the server's field errors at the top of a re-rendered form. Without JavaScript it is a
 * visible list at the top of the form; with JavaScript it takes focus on load and each message becomes
 * a link to its field (`href` = the control's real id; a click moves focus there). It is announced once:
 * as the focused, labelled region — no `role=alert` on top of the focus (DESIGN.md §8.1). Messages name
 * the field by its visible label. The form-level error (`form`) is shown by the page itself. A page
 * with several forms names each form's error keys (`errorKeys`), as the errors of a re-render do not
 * say which action produced them.
 */
function ErrorSummary({ errorKeys }: { errorKeys?: ReadonlyArray<string> }) {
  const errors = useFieldErrors();
  const titleId = useId();
  const entries = Object.entries(errors).filter(
    ([key, message]) => key !== 'form' && message !== '' && (!errorKeys || errorKeys.includes(key)),
  );
  const signature = entries.map(([key, message]) => `${key}=${message}`).join('|');
  const ref = useRef<HTMLDivElement>(null);
  // Error key → id of its control in this form, found once hydrated (null before: plain text items).
  const [targets, setTargets] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    const box = ref.current;
    const form = box?.closest('form');
    if (!box || !form) {
      return;
    }
    const found: Record<string, string> = {};
    for (const [key, message] of entries) {
      const id = controlFor(form, key, message)?.id;
      if (id) {
        found[key] = id;
      }
    }
    setTargets(found);
    // Take focus only when an error belongs to a field of this form (another form may have failed).
    if (Object.keys(found).length > 0) {
      box.focus();
    }
    // Re-run per distinct set of errors (`signature`), not per render.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  if (entries.length === 0) {
    return null;
  }
  return (
    <div
      ref={ref}
      className="banner banner-error error-summary"
      role="region"
      aria-labelledby={titleId}
      tabIndex={-1}
      // Without JavaScript the re-rendered page starts here too (server HTML `autofocus`; I-36). With it,
      // the effect above moves focus (also after a client-side re-render, where autofocus does nothing).
      autoFocus
      data-testid="form-error-summary"
    >
      <div className="banner-body">
        <span className="dot" aria-hidden="true" />
        <div>
          <p className="error-summary-title" id={titleId}>
            入力内容を確認してください（{entries.length} 件）
          </p>
          <ul className="error-summary-list">
            {entries.map(([key, message]) => {
              const target = targets?.[key];
              return (
                <li key={key}>
                  {target ? (
                    <a href={`#${target}`} onClick={(e) => jumpToField(e, key, message)}>
                      {message}
                    </a>
                  ) : (
                    message
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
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

export function ValidatedForm(props: {
  action: string;
  testId: string;
  children: ReactNode;
  className?: string;
  /** Element id, for submit buttons placed outside the form (`form` attribute). */
  id?: string;
  /** The server error keys this form's error summary lists (default: all). For pages with several forms. */
  errorKeys?: ReadonlyArray<string>;
}) {
  useEffect(() => dropActionQuery(props.action), [props.action]);
  return (
    <form
      method="post"
      action={props.action}
      noValidate
      id={props.id}
      data-testid={props.testId}
      className={props.className}
      onSubmit={blockInvalidSubmit}
    >
      <ErrorSummary errorKeys={props.errorKeys} />
      {props.children}
    </form>
  );
}

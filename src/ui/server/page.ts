// Helpers for page loaders and actions (`pages/**/*.server.ts` only: never import from a component).
import type { CloudContext } from 'void';
import { ValidationError } from 'void/handler';
import type { Flash } from '../flash';
import { fixedFlash } from '../flash';
import '../shared';

/** Shows `flash` as this page's toast (null hides it). */
export function setFlash(c: CloudContext, flash: Flash | null): void {
  c.set('shared', { ...c.get('shared'), flash });
}

/** The fixed `?flash=<key>` toast of the request URL. */
export function setQueryFlash(c: CloudContext): void {
  setFlash(c, fixedFlash(c.req.query('flash')));
}

/** Text fields of a submission (files are never accepted by the UI forms). */
export type FormBody = Record<string, string | Array<string>>;

/** The urlencoded / multipart body; repeated keys (`ids[]`, `param_name[]`) become arrays. */
export async function readForm(c: CloudContext): Promise<FormBody> {
  const raw = await c.req.parseBody({ all: true });
  const body: FormBody = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') {
      body[key] = value;
    } else if (Array.isArray(value)) {
      body[key] = value.filter((v): v is string => typeof v === 'string');
    }
  }
  return body;
}

/** First value of a field as a string ('' when absent or a file). */
export function formString(body: FormBody, key: string): string {
  const value = body[key];
  return (typeof value === 'string' ? value : value?.[0]) ?? '';
}

/** Every value of a repeated field, in document order. */
export function formStrings(body: FormBody, key: string): Array<string> {
  const value = body[key];
  if (value === undefined) {
    return [];
  }
  return typeof value === 'string' ? [value] : value;
}

/** Re-render the page with field errors (the component reads them from `ErrorsContext`). */
export function failValidation(errors: Record<string, string>): never {
  throw new ValidationError(errors);
}

/**
 * Per-request state an action leaves for the re-render of its page (architecture §8.2): the entered
 * values of a failed action, a conflict, a one-time result. The action and the loader run in the
 * same request context, which keys the store.
 */
export interface FormState<T> {
  set(c: CloudContext, value: T): void;
  get(c: CloudContext): T | null;
  fail(c: CloudContext, errors: Record<string, string>, value: T): never;
}

/** Declare as `const form: FormState<X> = formState()` (an explicit type lets `fail` narrow). */
export function formState<T>(): FormState<T> {
  const store = new WeakMap<CloudContext, T>();
  return {
    set(c: CloudContext, value: T): void {
      store.set(c, value);
    },
    get(c: CloudContext): T | null {
      return store.get(c) ?? null;
    },
    /** Store `value`, then re-render with field errors. */
    fail(c: CloudContext, errors: Record<string, string>, value: T): never {
      store.set(c, value);
      throw new ValidationError(errors);
    },
  };
}

/** Query value restricted to an allowed set (anything else is ignored, like the legacy UI). */
export function pickEnum<T extends string>(value: string | undefined, allowed: ReadonlyArray<T>): T | undefined {
  return allowed.find((v) => v === value);
}

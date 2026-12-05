// Structured log lines (architecture §4.7, C2-07): one JSON object per line on the console, which
// Workers Logs collects. Every line has `level`, `msg` (the event name) and, inside a request, the
// `request_id` set by middleware/00.request-context.ts (Cloudflare's `cf-ray`, else a random id).
// Never pass token plaintext, passwords, signing keys, cookies or request bodies as fields.
import { AsyncLocalStorage } from 'node:async_hooks';

export type LogLevel = 'info' | 'warn' | 'error';

/** JSON-serializable field values. */
type LogValue = string | number | boolean | null | undefined | ReadonlyArray<LogValue> | LogFields;
export interface LogFields {
  readonly [key: string]: LogValue;
}

const requestIds = new AsyncLocalStorage<string>();

/** Shape of an accepted `cf-ray` value (C3-05): 1–128 characters of `[0-9A-Za-z-]`. */
const REQUEST_ID_RE = /^[0-9A-Za-z-]{1,128}$/;

/**
 * The request id of a request: its `cf-ray` header when it looks like one (on Cloudflare the edge sets
 * it; in dev, preview or Docker a client can send anything), otherwise a random UUID (C3-05).
 */
export function requestIdOf(headers: Headers): string {
  const ray = headers.get('cf-ray');
  return ray !== null && REQUEST_ID_RE.test(ray) ? ray : crypto.randomUUID();
}

/** Runs `fn` with `requestId` attached to every line it logs (also across awaits). */
export function withRequestId<T>(requestId: string, fn: () => T): T {
  return requestIds.run(requestId, fn);
}

/** Logs one line `{level, msg, request_id?, ...fields}`; fields cannot replace the first three. */
export function log(level: LogLevel, msg: string, fields: LogFields = {}): void {
  const { level: _level, msg: _msg, request_id: _requestId, ...rest } = fields;
  const line = JSON.stringify({ level, msg, request_id: requestIds.getStore(), ...rest });
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

/** Longest error message kept in a log line; longer ones are cut (bounded lines, less incidental data). */
const MAX_ERROR_MESSAGE = 500;

export type ErrorLogFields = {
  name: string;
  message: string;
  stack?: string;
  /** Name and message of the direct cause (e.g. the D1 error behind a failed query), sanitized the same way. */
  cause?: { name: string; message: string };
};

/**
 * Drizzle's DrizzleQueryError: message `Failed query: <sql>\nparams: <bound values>` plus `query` and
 * `params` properties (node_modules/drizzle-orm/errors.js). Detected structurally so this module does
 * not depend on drizzle-orm (and still works if several copies are installed).
 */
function isQueryError(error: Error): error is Error & { query: string; params: unknown } {
  return 'query' in error && typeof error.query === 'string' && 'params' in error;
}

function truncate(text: string): string {
  return text.length > MAX_ERROR_MESSAGE ? `${text.slice(0, MAX_ERROR_MESSAGE)}…` : text;
}

/** Message that is safe to log: a failed query keeps its SQL (placeholders only) and drops the bound values. */
function safeMessage(error: Error): string {
  return truncate(isQueryError(error) ? `Failed query: ${error.query}` : error.message);
}

/**
 * Stack frames only, headed by `name: <safe message>`. The original first line(s) repeat the message,
 * which for a failed query contains the bound values.
 */
function safeStack(error: Error, message: string): string | undefined {
  if (error.stack === undefined) {
    return undefined;
  }
  const frames = error.stack.split('\n').filter((line) => /^\s+at /.test(line));
  return [`${error.name}: ${message}`, ...frames].join('\n');
}

/**
 * Error details for a log line (C3-03): name, message, stack frames and the direct cause's name and
 * message. Bound query parameters (emails, password hashes, session ids, test case bodies) never
 * appear: for a DrizzleQueryError only the SQL text is kept, also in the stack header. Messages are
 * cut at 500 characters. Other attached data (`params`, nested causes, custom properties) is dropped.
 */
export function errorFields(error: unknown): ErrorLogFields | string {
  if (!(error instanceof Error)) {
    return truncate(String(error));
  }
  const message = safeMessage(error);
  const fields: ErrorLogFields = { name: error.name, message };
  const stack = safeStack(error, message);
  if (stack !== undefined) {
    fields.stack = stack;
  }
  if (error.cause instanceof Error) {
    fields.cause = { name: error.cause.name, message: safeMessage(error.cause) };
  }
  return fields;
}

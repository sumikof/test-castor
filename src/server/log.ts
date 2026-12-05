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

/** The request id of a request: its `cf-ray` header when Cloudflare set one, otherwise a random id. */
export function requestIdOf(headers: Headers): string {
  return headers.get('cf-ray') || crypto.randomUUID();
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

/** Error details for a log line: name, message and stack only (no `cause` chains or attached data). */
export function errorFields(error: unknown): { name: string; message: string; stack?: string } | string {
  return error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error);
}

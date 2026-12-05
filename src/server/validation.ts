import type { Context } from 'hono';
import { z } from 'zod';
import type { ValidationIssue } from '../schemas/errors';
import { ApiError } from './errors';

/** Zod issues in the legacy `details` format: `[{ path: "a.b.0", msg }]`. */
export function toValidationIssues(issues: ReadonlyArray<z.core.$ZodIssue>): Array<ValidationIssue> {
  return issues.map((issue) => ({ path: issue.path.map(String).join('.'), msg: issue.message }));
}

/**
 * Validates `value` against `schema` and returns the parsed output (unknown keys stripped, as zod does
 * by default). Throws ApiError VALIDATION_FAILED (422) with one `{path,msg}` per issue.
 */
export function parseInput<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiError('VALIDATION_FAILED', 'validation failed', toValidationIssues(result.error.issues));
  }
  return result.data;
}

const jsonValueSchema = z.json();

/** Any value `JSON.parse` can produce. */
export type JsonValue = z.output<typeof jsonValueSchema>;

const JSON_CONTENT_TYPE_RE = /^application\/([a-z-.]+\+)?json(;|$)/i;

/**
 * Reads a JSON request body for API handlers.
 *
 * - Content-Type is not JSON (e.g. a form post): returns `{}` without reading the body, so schema
 *   validation then reports the missing fields as 422 VALIDATION_FAILED (legacy behavior).
 * - JSON Content-Type with an empty or malformed body: 422 VALIDATION_FAILED with
 *   `details: [{ path: "", msg: "malformed JSON body" }]`. Intentional fix: legacy answered 500 INTERNAL.
 */
export async function readJsonBody(c: Context): Promise<JsonValue> {
  const contentType = c.req.header('content-type') ?? '';
  if (!JSON_CONTENT_TYPE_RE.test(contentType)) {
    return {};
  }
  const text = await c.req.text();
  try {
    const parsed: unknown = JSON.parse(text);
    return jsonValueSchema.parse(parsed);
  } catch {
    throw new ApiError('VALIDATION_FAILED', 'validation failed', [{ path: '', msg: 'malformed JSON body' }]);
  }
}

/** `parseInput(schema, await readJsonBody(c))`. */
export async function parseJsonBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  return parseInput(schema, await readJsonBody(c));
}

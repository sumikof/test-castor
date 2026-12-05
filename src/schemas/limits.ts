import { z } from 'zod';

/** Input limits of the API contract (feature-inventory §1.1.4). Byte limits count UTF-8 bytes of the JSON. */
export const LIMITS = {
  /** Organization, display, project, token and parameter-row names. */
  name: 100,
  email: 254,
  title: 200,
  target: 512,
  /** Each of given / when / then. */
  gwt: 10_000,
  parametersBytes: 100 * 1024,
  metadataBytes: 10 * 1024,
  /** source_ref JSON bytes (SEC-05, SC-29; legacy had no bound). Same budget as metadata. */
  sourceRefBytes: 10 * 1024,
  observedBytes: 256 * 1024,
  repoUrl: 2000,
  passwordMin: 8,
  passwordMax: 128,
  externalRef: 512,
  fingerprint: 512,
  origin: 128,
  bulkMax: 100,
  /** Length of one id in a bulk request (ids are UUIDs, 36 chars; SEC-05, SC-29). */
  idMax: 64,
  pageMax: 100,
  pageDefault: 50,
} as const;

/** True when the UTF-8 encoding of `JSON.stringify(value)` is at most `max` bytes. */
export const jsonByteMax = (max: number) => (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length <= max;

export const nameSchema = z.string().min(1).max(LIMITS.name);
/** Not trimmed or lower-cased: emails are case-sensitive in the API (G-10). */
export const emailSchema = z.email().max(LIMITS.email);
export const passwordSchema = z.string().min(LIMITS.passwordMin).max(LIMITS.passwordMax);
export const originSchema = z
  .string()
  .min(1)
  .max(LIMITS.origin)
  .regex(/^[a-z0-9\-_.]+$/);
export const printableAscii = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[\u0020-\u007e]+$/);
export const repoUrlSchema = z
  .string()
  .max(LIMITS.repoUrl)
  .pipe(z.url())
  .refine((url) => /^https?:\/\//.test(url), 'http/https のみ');

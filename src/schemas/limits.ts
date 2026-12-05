import { z } from 'zod';
import { LIMITS } from './limit-values';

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

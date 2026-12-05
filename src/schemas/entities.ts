import { z } from 'zod';
import { jsonByteMax } from './limits';
import { LIMITS } from './limit-values';

/** One data-driven row of `parameters`: `{name?, inputs, expected}`. */
export const parameterRowSchema = z.object({
  name: z.string().max(LIMITS.name).optional(),
  inputs: z.unknown(),
  expected: z.unknown(),
});
export const parametersSchema = z
  .array(parameterRowSchema)
  .refine(jsonByteMax(LIMITS.parametersBytes), `parameters は ${LIMITS.parametersBytes} bytes 以内`);
export const metadataSchema = z
  .record(z.string(), z.json())
  .refine(jsonByteMax(LIMITS.metadataBytes), `metadata は ${LIMITS.metadataBytes} bytes 以内`);
export const sourceRefSchema = z
  .record(z.string(), z.json())
  .refine(jsonByteMax(LIMITS.sourceRefBytes), `source_ref は ${LIMITS.sourceRefBytes} bytes 以内`);
export const confidenceSchema = z.number().min(0).max(1);

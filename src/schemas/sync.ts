import { z } from 'zod';
import { confidenceSchema, parametersSchema, sourceRefSchema } from './entities';
import { CATEGORIES } from './enums';
import { jsonByteMax, originSchema, printableAscii } from './limits';
import { LIMITS } from './limit-values';

/** Observations per chunk (sync-protocol: "1 chunk ≤ 500"). Returned as `max_chunk_size` by /sync/start. */
export const MAX_CHUNK_SIZE = 500;

/** Fixed key set of an observation as the satellite saw it. */
export const observedSchema = z
  .object({
    title: z.string().min(1).max(LIMITS.title),
    given: z.string().min(1).max(LIMITS.gwt),
    when: z.string().min(1).max(LIMITS.gwt),
    then: z.string().min(1).max(LIMITS.gwt),
    parameters: parametersSchema,
    source_ref: sourceRefSchema,
    schema_version: z.string().min(1).max(32),
  })
  .refine(jsonByteMax(LIMITS.observedBytes), `observed は ${LIMITS.observedBytes} bytes 以内`);
export type Observed = z.output<typeof observedSchema>;

/**
 * One observation of a chunk. `category` (optional, default `normal` when the canonical test case is
 * created) is a top-level field because `observed` has a fixed key set. The top-level `source_ref` is
 * accepted but ignored (`observed.source_ref` is the mirrored one).
 */
export const observationSchema = z.object({
  external_ref: printableAscii(LIMITS.externalRef),
  fingerprint: printableAscii(LIMITS.fingerprint),
  category: z.enum(CATEGORIES).optional(),
  observed: observedSchema,
  confidence: confidenceSchema.optional(),
  source_ref: sourceRefSchema.optional(),
});
export type ObservationInput = z.output<typeof observationSchema>;

export const syncStartInput = z.object({ origin: originSchema });
export const syncChunkInput = z.object({ observations: z.array(observationSchema).min(1).max(MAX_CHUNK_SIZE) });

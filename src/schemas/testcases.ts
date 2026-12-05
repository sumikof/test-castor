import { z } from 'zod';
import { confidenceSchema, metadataSchema, parametersSchema, sourceRefSchema } from './entities';
import { BULK_ACTIONS, CATEGORIES, OWNERSHIPS, STATUSES } from './enums';
import { originSchema } from './limits';
import { LIMITS } from './limit-values';

const titleSchema = z.string().min(1).max(LIMITS.title);
const targetSchema = z.string().max(LIMITS.target);
const stepSchema = z.string().min(1).max(LIMITS.gwt);

/** POST /projects/:pid/testcases. */
export const createTestCaseInput = z.object({
  title: titleSchema,
  target: targetSchema.optional(),
  category: z.enum(CATEGORIES),
  given: stepSchema,
  when: stepSchema,
  then: stepSchema,
  parameters: parametersSchema.optional(),
  status: z.enum(STATUSES).default('draft'),
  confidence: confidenceSchema.optional(),
  source_ref: sourceRefSchema.optional(),
  metadata: metadataSchema.optional(),
});
export type CreateTestCaseInput = z.output<typeof createTestCaseInput>;

/**
 * PATCH /projects/:pid/testcases/:id: an omitted key keeps the value, an explicit null clears it.
 * `source_ref` is accepted for compatibility but ignored (not a human-owned column, B-22).
 */
export const patchTestCaseInput = z.object({
  title: titleSchema.optional(),
  target: targetSchema.nullable().optional(),
  category: z.enum(CATEGORIES).optional(),
  given: stepSchema.optional(),
  when: stepSchema.optional(),
  then: stepSchema.optional(),
  parameters: parametersSchema.nullable().optional(),
  status: z.enum(STATUSES).optional(),
  confidence: confidenceSchema.nullable().optional(),
  source_ref: sourceRefSchema.nullable().optional(),
  metadata: metadataSchema.nullable().optional(),
});
export type PatchTestCaseInput = z.output<typeof patchTestCaseInput>;

/** POST /projects/:pid/testcases/bulk. */
export const bulkInput = z.object({
  ids: z.array(z.string().min(1).max(LIMITS.idMax)).min(1).max(LIMITS.bulkMax),
  action: z.enum(BULK_ACTIONS),
});
export type BulkInput = z.output<typeof bulkInput>;

const boolParam = z.enum(['true', 'false']).transform((value) => value === 'true');
const cursorParam = z.string().optional();
const limitParam = z.coerce.number().int().min(1).max(LIMITS.pageMax).default(LIMITS.pageDefault);

/** Query of GET /projects/:pid/testcases. Every filter is AND-ed. */
export const listTestCasesQuery = z.object({
  status: z.enum(STATUSES).optional(),
  category: z.enum(CATEGORIES).optional(),
  ownership: z.enum(OWNERSHIPS).optional(),
  drift: boolParam.optional(),
  is_stale: boolParam.optional(),
  target: targetSchema.optional(),
  cursor: cursorParam,
  limit: limitParam,
});
export type ListTestCasesQuery = z.output<typeof listTestCasesQuery>;

/** Query of the paginated sub-resources without filters (history). */
export const pageQuery = z.object({ cursor: cursorParam, limit: limitParam });

/** Query of GET /projects/:pid/testcases/:id/observations. */
export const observationsQuery = z.object({ origin: originSchema.optional(), cursor: cursorParam, limit: limitParam });

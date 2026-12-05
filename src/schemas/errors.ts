import { z } from 'zod';

/** API error codes (feature-inventory §1.1.2), in legacy order. */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'OCC_CONFLICT',
  'DUPLICATE_SYNC_SESSION',
  'CROSS_TENANT',
  'NOT_FOUND',
  'SESSION_EXPIRED',
  'RATE_LIMITED',
  'UNAUTHORIZED',
  'SETUP_ALREADY_COMPLETE',
  'PRECONDITION_REQUIRED',
  'NO_DRIFT',
  'FORBIDDEN',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** HTTP status and retryable flag of each code; only RATE_LIMITED and INTERNAL are retryable. */
export const ERROR_DEFINITIONS = {
  VALIDATION_FAILED: { status: 422, retryable: false },
  OCC_CONFLICT: { status: 409, retryable: false },
  DUPLICATE_SYNC_SESSION: { status: 409, retryable: false },
  CROSS_TENANT: { status: 403, retryable: false },
  NOT_FOUND: { status: 404, retryable: false },
  SESSION_EXPIRED: { status: 410, retryable: false },
  RATE_LIMITED: { status: 429, retryable: true },
  UNAUTHORIZED: { status: 401, retryable: false },
  SETUP_ALREADY_COMPLETE: { status: 409, retryable: false },
  PRECONDITION_REQUIRED: { status: 428, retryable: false },
  NO_DRIFT: { status: 422, retryable: false },
  FORBIDDEN: { status: 403, retryable: false },
  INTERNAL: { status: 500, retryable: true },
} as const satisfies Record<ErrorCode, { status: number; retryable: boolean }>;

export type ErrorStatus = (typeof ERROR_DEFINITIONS)[ErrorCode]['status'];

/** `details` of VALIDATION_FAILED: one entry per failing field, path joined with ".". */
export const validationIssueSchema = z.object({ path: z.string(), msg: z.string() });
export type ValidationIssue = z.infer<typeof validationIssueSchema>;

/** Unified error envelope `{error:{code,message,details?,retryable}}`; `details` is omitted when absent. */
export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.unknown().optional(),
    retryable: z.boolean(),
  }),
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

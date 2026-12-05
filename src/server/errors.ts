import { ERROR_DEFINITIONS } from '../schemas/errors';
import type { ErrorCode, ErrorEnvelope, ErrorStatus } from '../schemas/errors';

export interface ApiErrorOptions {
  /** Extra response headers, e.g. `Retry-After` for RATE_LIMITED. */
  headers?: Record<string, string>;
  /**
   * HTTP status other than the code's own. Only 413 for an oversized body, which keeps the code
   * VALIDATION_FAILED (no new error code in the contract; see `payloadTooLargeError`).
   */
  status?: 413;
}

/**
 * The only error type API code throws for an expected failure. Status and retryable come from the
 * ERROR_DEFINITIONS table. `getResponse()` (the HTTPException protocol) makes Void's error handler
 * answer with the envelope directly, without logging an expected 4xx as a server error;
 * middleware/02.api-errors.ts produces the same envelope for anything that escapes as an exception.
 */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: ErrorStatus | 413;
  readonly retryable: boolean;
  readonly details: unknown;
  readonly headers: Record<string, string>;

  constructor(code: ErrorCode, message: string, details?: unknown, options: ApiErrorOptions = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = options.status ?? ERROR_DEFINITIONS[code].status;
    this.retryable = ERROR_DEFINITIONS[code].retryable;
    this.details = details;
    this.headers = options.headers ?? {};
  }

  getResponse(): Response {
    return Response.json(toErrorEnvelope(this), { status: this.status, headers: this.headers });
  }
}

/** Envelope for an ApiError. `details` is left out entirely (not `null`) when undefined. */
export function toErrorEnvelope(error: ApiError): ErrorEnvelope {
  if (error.details === undefined) {
    return { error: { code: error.code, message: error.message, retryable: error.retryable } };
  }
  return { error: { code: error.code, message: error.message, details: error.details, retryable: error.retryable } };
}

/** Envelope for any unexpected failure. The real error is only logged, never returned. */
export const INTERNAL_ERROR_ENVELOPE: ErrorEnvelope = {
  error: { code: 'INTERNAL', message: 'internal error', retryable: true },
};

/**
 * 413 for a request body over its size limit (SEC-03). The code stays VALIDATION_FAILED, the existing
 * code for "this input is not acceptable" (not retryable), so clients that switch on the documented
 * error codes need no change; the HTTP status says why and `details` names the limit.
 */
export function payloadTooLargeError(maxBytes: number): ApiError {
  return new ApiError(
    'VALIDATION_FAILED',
    'request body too large',
    [{ path: '', msg: `request body exceeds ${maxBytes} bytes` }],
    { status: 413 },
  );
}

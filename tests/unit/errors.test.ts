import { describe, expect, it } from 'vitest';
import { ERROR_CODES, ERROR_DEFINITIONS, errorEnvelopeSchema } from '../../src/schemas/errors';
import { ApiError, INTERNAL_ERROR_ENVELOPE, toErrorEnvelope } from '../../src/server/errors';

describe('ERROR_DEFINITIONS', () => {
  it('keeps the 13 legacy codes with their HTTP status', () => {
    expect(Object.fromEntries(ERROR_CODES.map((code) => [code, ERROR_DEFINITIONS[code].status]))).toEqual({
      VALIDATION_FAILED: 422,
      OCC_CONFLICT: 409,
      DUPLICATE_SYNC_SESSION: 409,
      CROSS_TENANT: 403,
      NOT_FOUND: 404,
      SESSION_EXPIRED: 410,
      RATE_LIMITED: 429,
      UNAUTHORIZED: 401,
      SETUP_ALREADY_COMPLETE: 409,
      PRECONDITION_REQUIRED: 428,
      NO_DRIFT: 422,
      FORBIDDEN: 403,
      INTERNAL: 500,
    });
  });

  it('marks only RATE_LIMITED and INTERNAL as retryable', () => {
    expect(ERROR_CODES.filter((code) => ERROR_DEFINITIONS[code].retryable)).toEqual(['RATE_LIMITED', 'INTERNAL']);
  });
});

describe('ApiError', () => {
  it('takes status and retryable from the table', () => {
    const error = new ApiError('RATE_LIMITED', 'too many attempts');
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'ApiError', code: 'RATE_LIMITED', status: 429, retryable: true });
    expect(new ApiError('NOT_FOUND', 'not found')).toMatchObject({ status: 404, retryable: false });
  });

  it('omits the details key when there are no details', () => {
    const envelope = toErrorEnvelope(new ApiError('FORBIDDEN', 'insufficient role'));
    expect(envelope).toEqual({ error: { code: 'FORBIDDEN', message: 'insufficient role', retryable: false } });
    expect('details' in envelope.error).toBe(false);
    expect(JSON.stringify(envelope)).toBe(
      '{"error":{"code":"FORBIDDEN","message":"insufficient role","retryable":false}}',
    );
  });

  it('serializes details between message and retryable, like legacy', () => {
    const details = [{ path: 'title', msg: 'Required' }];
    expect(JSON.stringify(toErrorEnvelope(new ApiError('VALIDATION_FAILED', 'validation failed', details)))).toBe(
      '{"error":{"code":"VALIDATION_FAILED","message":"validation failed","details":[{"path":"title","msg":"Required"}],"retryable":false}}',
    );
  });

  it('getResponse() answers with status, envelope and extra headers', async () => {
    const res = new ApiError('RATE_LIMITED', 'too many attempts', undefined, {
      headers: { 'Retry-After': '42' },
    }).getResponse();
    expect(res.status).toBe(429);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('retry-after')).toBe('42');
    expect(await res.json()).toEqual({
      error: { code: 'RATE_LIMITED', message: 'too many attempts', retryable: true },
    });
  });

  it('INTERNAL envelope is fixed and valid', () => {
    expect(errorEnvelopeSchema.parse(INTERNAL_ERROR_ENVELOPE)).toEqual({
      error: { code: 'INTERNAL', message: 'internal error', retryable: true },
    });
  });
});

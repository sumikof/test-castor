import { defineHandler } from 'void';
import { setupInput } from '../../../src/schemas/accounts';
import { ApiError } from '../../../src/server/errors';
import { isSetupComplete, setupOrganization, toOrganizationJson, verifySetupToken } from '../../../src/server/setup';
import { parseJsonBody } from '../../../src/server/validation';

/** Header carrying the one-time setup secret (SETUP_TOKEN, C3-01 / ADR-0012). */
const SETUP_TOKEN_HEADER = 'x-setup-token';

/**
 * E01: one-time initial setup. No user authentication; before setup the request must present
 * SETUP_TOKEN in `X-Setup-Token` (403 FORBIDDEN otherwise, also when the server has none configured).
 * Once set up, the answer stays 409 SETUP_ALREADY_COMPLETE with or without the header.
 * Cross-origin requests are refused by middleware 03.
 */
export const POST = defineHandler(async (c) => {
  if (!(await isSetupComplete())) {
    const check = await verifySetupToken(c.req.header(SETUP_TOKEN_HEADER));
    if (check === 'not_configured') {
      throw new ApiError('FORBIDDEN', 'setup is disabled: SETUP_TOKEN is not configured on the server');
    }
    if (check === 'mismatch') {
      throw new ApiError('FORBIDDEN', 'invalid or missing setup token (X-Setup-Token)');
    }
  }
  const input = await parseJsonBody(c, setupInput);
  const result = await setupOrganization({
    organizationName: input.organization_name,
    adminEmail: input.admin_email,
    adminPassword: input.admin_password,
    adminDisplayName: input.admin_display_name,
  });
  if (result === 'already_complete') {
    throw new ApiError('SETUP_ALREADY_COMPLETE', 'setup already complete');
  }
  const { user } = result;
  return c.json(
    {
      organization: toOrganizationJson(result.organization),
      user: {
        id: user.id,
        email: user.email,
        display_name: user.displayName,
        role: user.role,
        created_at: user.createdAt,
      },
    },
    201,
  );
});

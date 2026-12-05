import { defineHandler } from 'void';
import { setupInput } from '../../../src/schemas/accounts';
import { ApiError } from '../../../src/server/errors';
import { setupOrganization, toOrganizationJson } from '../../../src/server/setup';
import { parseJsonBody } from '../../../src/server/validation';

/** E01: one-time initial setup (no authentication; cross-origin requests are refused by middleware 03). */
export const POST = defineHandler(async (c) => {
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

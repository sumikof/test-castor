import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { revokeToken } from '../../../../../src/server/tokens';
import { requirePageProjectContext } from '../../../../../src/ui/server/project';
import { tokenListItems } from '../../../../../src/ui/server/tokens';
import { projectUrls } from '../../../../../src/ui/urls';

export type Props = InferProps<typeof loader>;

/** S-16 revoke confirmation (admin only); an unknown or already revoked token goes back to the list. */
export const loader = defineHandler(async (c) => {
  const { project } = await requirePageProjectContext(c, 'token.manage');
  const { items } = await tokenListItems(project.id);
  const token = items.find((t) => t.id === c.req.param('id') && !t.revoked);
  if (!token) {
    return c.redirect(projectUrls(project.id).tokens, 302);
  }
  return { project, tokens: items, token: { id: token.id, name: token.name } };
});

export const head = defineHead(() => ({ title: 'API トークン' }));

export const actions = {
  revoke: defineHandler(async (c) => {
    const { project } = await requirePageProjectContext(c, 'token.manage');
    const tokenId = c.req.param('id') ?? '';
    const tokens = projectUrls(project.id).tokens;
    const revoked = await revokeToken(project.id, tokenId);
    if (!revoked) {
      return c.redirect(tokens, 303);
    }
    return c.redirect(`${tokens}?flash=token_revoked&id=${encodeURIComponent(revoked.id)}`, 303);
  }),
};

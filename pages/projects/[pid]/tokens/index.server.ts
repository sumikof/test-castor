import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { fixedFlash, tokenRevokedFlash } from '../../../../src/ui/flash';
import { setFlash } from '../../../../src/ui/server/page';
import { requirePageProjectContext } from '../../../../src/ui/server/project';
import { tokenListItems } from '../../../../src/ui/server/tokens';

export type Props = InferProps<typeof loader>;

/** S-16 (admin only). */
export const loader = defineHandler(async (c) => {
  const { project } = await requirePageProjectContext(c, 'token.manage');
  const { rows, items } = await tokenListItems(project.id);
  const key = c.req.query('flash');
  // B-19: the revoked token's name comes from the database, never from the URL.
  const revoked = key === 'token_revoked' ? rows.find((t) => t.id === c.req.query('id')) : undefined;
  setFlash(c, revoked ? tokenRevokedFlash(revoked.name) : fixedFlash(key));
  return { project, tokens: items };
});

export const head = defineHead(() => ({ title: 'API トークン' }));

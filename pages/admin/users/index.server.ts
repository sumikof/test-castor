import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { requirePageUser } from '../../../src/server/auth/guards';
import { listUsers } from '../../../src/server/users';
import { setFlash } from '../../../src/ui/server/page';
import { toUserListItem, userFlash } from '../../../src/ui/server/users';

export type Props = InferProps<typeof loader>;

/** S-18 (admin only). */
export const loader = defineHandler(async (c) => {
  const user = requirePageUser(c, 'user.manage');
  const users = await listUsers(user.organizationId);
  setFlash(c, userFlash(c, users));
  return { users: users.map(toUserListItem) };
});

export const head = defineHead(() => ({ title: 'ユーザー管理' }));

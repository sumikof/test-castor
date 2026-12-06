import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { requirePageUser } from '../../src/server/auth/guards';
import { setQueryFlash } from '../../src/ui/server/page';
import { projectHubData } from '../../src/ui/server/project';

export type Props = InferProps<typeof loader>;

/** S-06 overview hub (every signed-in role). `?attention=1` / `?metric=` narrow the rows (GET links). */
export const loader = defineHandler(async (c) => {
  const user = requirePageUser(c);
  setQueryFlash(c);
  return { hub: await projectHubData(c, user) };
});

export const head = defineHead(() => ({ title: 'プロジェクト' }));

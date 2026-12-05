import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { requirePageUser } from '../../src/server/auth/guards';
import { listProjects } from '../../src/server/projects';
import { setQueryFlash } from '../../src/ui/server/page';

export type Props = InferProps<typeof loader>;

/** S-06 (every signed-in role). */
export const loader = defineHandler(async (c) => {
  const user = requirePageUser(c);
  setQueryFlash(c);
  const projects = await listProjects(user.organizationId);
  return { projects: projects.map(({ id, name, repoUrl, testcaseCount }) => ({ id, name, repoUrl, testcaseCount })) };
});

export const head = defineHead(() => ({ title: 'プロジェクト一覧' }));

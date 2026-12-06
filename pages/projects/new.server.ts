import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { nameSchema, repoUrlSchema } from '../../src/schemas/limits';
import { requirePageUser } from '../../src/server/auth/guards';
import { createProject } from '../../src/server/projects';
import { PROJECT_MSG } from '../../src/ui/messages';
import { formString, formState, readForm } from '../../src/ui/server/page';
import { projectHubData } from '../../src/ui/server/project';
import type { FormState } from '../../src/ui/server/page';

interface ProjectValues {
  name: string;
  repo_url: string;
}

const form: FormState<ProjectValues> = formState();

export type Props = InferProps<typeof loader>;

/** S-07: the S-06 hub with the create dialog open (admin only). */
export const loader = defineHandler(async (c) => {
  const user = requirePageUser(c, 'project.write');
  return {
    hub: await projectHubData(c, user),
    values: form.get(c) ?? { name: '', repo_url: '' },
  };
});

export const head = defineHead(() => ({ title: 'プロジェクト' }));

export const actions = {
  create: defineHandler(async (c) => {
    const user = requirePageUser(c, 'project.write');
    const body = await readForm(c);
    const values: ProjectValues = {
      name: formString(body, 'name').trim(),
      repo_url: formString(body, 'repo_url').trim(),
    };
    const errors: Record<string, string> = {};
    if (values.name === '') {
      errors.name = PROJECT_MSG.nameRequired;
    } else if (!nameSchema.safeParse(values.name).success) {
      errors.name = PROJECT_MSG.nameTooLong;
    }
    if (values.repo_url !== '' && !repoUrlSchema.safeParse(values.repo_url).success) {
      errors.repo_url = PROJECT_MSG.repoInvalid;
    }
    if (Object.keys(errors).length > 0) {
      form.fail(c, errors, values);
    }
    const project = await createProject(user.organizationId, { name: values.name, repoUrl: values.repo_url || null });
    // Back to the hub (the URL and flash are the regression contract), at the new row: the fragment scrolls
    // it into view wherever the hub's order puts it, and the row is marked by `:target` (I-44).
    return c.redirect(`/projects?flash=project_created#project-${project.id}`, 303);
  }),
};

import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { createTestCaseInput } from '../../../../src/schemas/testcases';
import { historyActor } from '../../../../src/server/auth/guards';
import { createTestCase } from '../../../../src/server/testcases';
import { formState, readForm } from '../../../../src/ui/server/page';
import type { FormState } from '../../../../src/ui/server/page';
import { requirePageProjectContext } from '../../../../src/ui/server/project';
import {
  createPayload,
  emptyFormValues,
  issuesToErrors,
  parseFormBody,
  validateForm,
} from '../../../../src/ui/testcase-form';
import type { TestCaseFormValues } from '../../../../src/ui/testcase-form';
import { testCaseUrls } from '../../../../src/ui/urls';

const form: FormState<TestCaseFormValues> = formState();

export type Props = InferProps<typeof loader>;

/** S-09 (editor and up). */
export const loader = defineHandler(async (c) => {
  const { project } = await requirePageProjectContext(c, 'testcase.write');
  return { project, values: form.get(c) ?? emptyFormValues() };
});

export const head = defineHead(() => ({ title: 'テストケース作成' }));

export const actions = {
  create: defineHandler(async (c) => {
    const { user, project } = await requirePageProjectContext(c, 'testcase.write');
    const values = parseFormBody(await readForm(c));
    const errors = validateForm(values);
    if (Object.keys(errors).length > 0) {
      form.fail(c, errors, values);
    }
    const parsed = createTestCaseInput.safeParse(createPayload(values));
    if (!parsed.success) {
      form.fail(c, issuesToErrors(parsed.error.issues), values);
    }
    const tc = await createTestCase(project.id, historyActor({ kind: 'user', user }), parsed.data);
    return c.redirect(`${testCaseUrls(project.id, tc.id).detail}?flash=testcase_created`, 303);
  }),
};

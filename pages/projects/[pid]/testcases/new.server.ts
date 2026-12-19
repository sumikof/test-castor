import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { createTestCaseInput } from '../../../../src/schemas/testcases';
import { historyActor } from '../../../../src/server/auth/guards';
import { countTestCases, createTestCase } from '../../../../src/server/testcases';
import { formState, readForm } from '../../../../src/ui/server/page';
import type { FormState } from '../../../../src/ui/server/page';
import { requirePageProjectContext } from '../../../../src/ui/server/project';
import {
  addParamRowValues,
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

/**
 * S-09 (editor and up). On a re-render with a target typed (validation error, no-JS 「行を追加」), the
 * guide's overlap note counts the live cases of the list filtered by that target (read-only; the same
 * filter as the note's link, so the count is what the link shows).
 */
export const loader = defineHandler(async (c) => {
  const { project } = await requirePageProjectContext(c, 'testcase.write');
  const values = form.get(c) ?? emptyFormValues();
  const target = values.target.trim();
  const overlap =
    target === '' ? null : { target, count: await countTestCases(project.id, { target, archived: false }) };
  return { project, values, overlap };
});

export const head = defineHead(() => ({ title: 'テストケースを手動作成' }));

export const actions = {
  create: defineHandler(async (c) => {
    const { user, project } = await requirePageProjectContext(c, 'testcase.write');
    const body = await readForm(c);
    // No-JavaScript 「行を追加」: re-render with one more empty parameter row, without saving.
    const withRow = addParamRowValues(body);
    if (withRow) {
      form.set(c, withRow);
      return undefined;
    }
    const values = parseFormBody(body);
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

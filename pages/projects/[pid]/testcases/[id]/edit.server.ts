import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { editFormPatch } from '../../../../../src/domain/testcase-edit';
import { patchTestCaseInput } from '../../../../../src/schemas/testcases';
import { historyActor } from '../../../../../src/server/auth/guards';
import { updateTestCase } from '../../../../../src/server/testcases';
import { formString, formState, readForm, setQueryFlash } from '../../../../../src/ui/server/page';
import type { FormState } from '../../../../../src/ui/server/page';
import { requirePageTestCase } from '../../../../../src/ui/server/testcase';
import {
  editFormValues,
  issuesToErrors,
  parseFormBody,
  toFormValues,
  validateForm,
} from '../../../../../src/ui/testcase-form';
import type { TestCaseFormValues } from '../../../../../src/ui/testcase-form';
import { testCaseUrls } from '../../../../../src/ui/urls';

/** What a failed save leaves for the re-render: the user's values, and whether the version was stale. */
interface EditState {
  values: TestCaseFormValues;
  conflict: boolean;
}

const form: FormState<EditState> = formState();

export type Props = InferProps<typeof loader>;

/**
 * S-11 edit (editor and up). A machine-owned test case first shows the ownership warning
 * (`?confirmed=1` continues). A stale save (OCC) re-renders with a banner, the user's values and the
 * latest version, so the user can re-apply or reload.
 */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c, 'testcase.write');
  setQueryFlash(c);
  const state = form.get(c);
  const warn = tc.ownership === 'machine' && c.req.query('confirmed') !== '1' && !state;
  return {
    project,
    tc,
    warn,
    values: state?.values ?? toFormValues(tc),
    conflict: state?.conflict ?? false,
  };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

export const actions = {
  save: defineHandler(async (c) => {
    const { user, project, tc } = await requirePageTestCase(c, 'testcase.write');
    const detail = testCaseUrls(project.id, tc.id).detail;
    const body = await readForm(c);
    const values = parseFormBody(body);
    const errors = validateForm(values, tc.parameters ?? []);
    if (Object.keys(errors).length > 0) {
      form.fail(c, errors, { values, conflict: false } satisfies EditState);
    }
    // B-08: only what the user changed is written (an unedited save is a no-op).
    const patch = editFormPatch(tc, editFormValues(values, tc));
    const parsed = patchTestCaseInput.safeParse(patch);
    if (!parsed.success) {
      form.fail(c, issuesToErrors(parsed.error.issues), { values, conflict: false } satisfies EditState);
    }
    const version = Number(formString(body, 'version'));
    const actor = historyActor({ kind: 'user', user });
    const result = await updateTestCase(project.id, tc.id, actor, Number.isInteger(version) ? version : -1, patch);
    if (result.kind === 'conflict') {
      form.set(c, { values, conflict: true } satisfies EditState);
      return undefined;
    }
    if (result.kind === 'invalid_transition') {
      form.fail(c, { form: 'この操作は許可されていません' }, { values, conflict: false } satisfies EditState);
    }
    if (result.kind === 'not_found') {
      return c.redirect(detail, 303);
    }
    const transitioned = tc.ownership === 'machine' && result.testCase.ownership === 'human';
    return c.redirect(`${detail}?flash=${transitioned ? 'testcase_ownership_transitioned' : 'testcase_updated'}`, 303);
  }),
};

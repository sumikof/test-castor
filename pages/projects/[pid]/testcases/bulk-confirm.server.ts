import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { historyActor } from '../../../../src/server/auth/guards';
import { bulkAction } from '../../../../src/server/testcases';
import { bulkInput } from '../../../../src/schemas/testcases';
import { BULK_ACTIONS } from '../../../../src/schemas/enums';
import { formString, formStrings, pickEnum, readForm } from '../../../../src/ui/server/page';
import { requirePageProjectContext } from '../../../../src/ui/server/project';
import { testCaseListData } from '../../../../src/ui/server/testcase-list';
import { projectUrls } from '../../../../src/ui/urls';

export type Props = InferProps<typeof loader>;

/** S-15: the S-08 list (same query) with the bulk confirmation open (editor and up). */
export const loader = defineHandler(async (c) => {
  const { project } = await requirePageProjectContext(c, 'testcase.write');
  const ids = [...new Set(c.req.queries('ids[]') ?? [])];
  const action = pickEnum(c.req.query('action'), BULK_ACTIONS);
  if (ids.length === 0 || !action) {
    return c.redirect(projectUrls(project.id).testcases, 302);
  }
  return { ...(await testCaseListData(c, project)), bulk: { action, ids } };
});

export const head = defineHead(() => ({ title: 'テストケース一覧' }));

export const actions = {
  execute: defineHandler(async (c) => {
    const { user, project } = await requirePageProjectContext(c, 'testcase.write');
    const list = projectUrls(project.id).testcases;
    const body = await readForm(c);
    const parsed = bulkInput.safeParse({ ids: formStrings(body, 'ids[]'), action: formString(body, 'action') });
    if (!parsed.success) {
      return c.redirect(list, 303);
    }
    const actor = historyActor({ kind: 'user', user });
    const result = await bulkAction(project.id, parsed.data.ids, parsed.data.action, actor);
    const qs = new URLSearchParams({
      flash: 'bulk_result',
      action: parsed.data.action,
      updated: String(result.updated),
      skipped: String(result.skipped),
      errors: String(result.errors.length),
    });
    return c.redirect(`${list}?${qs.toString()}`, 303);
  }),
};

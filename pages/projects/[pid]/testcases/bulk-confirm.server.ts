import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { historyActor } from '../../../../src/server/auth/guards';
import { bulkActionFromPage, bulkApprovalPreview } from '../../../../src/server/testcases';
import { bulkInput } from '../../../../src/schemas/testcases';
import { BULK_ACTIONS } from '../../../../src/schemas/enums';
import { formString, formStrings, pickEnum, readForm } from '../../../../src/ui/server/page';
import { requirePageProjectContext } from '../../../../src/ui/server/project';
import { bulkPreview, testCaseListData } from '../../../../src/ui/server/testcase-list';
import { listContext, listUrlFromContext, parseListContext } from '../../../../src/ui/testcase-list';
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
  const [list, preview, approval] = await Promise.all([
    testCaseListData(c, project),
    bulkPreview(project.id, ids),
    // Approving: the stale / drift drafts it leaves out by default (I-41) and the machine-owned drafts
    // it hands to people (their agents' automatic updates stop; named in the notice).
    action === 'approve' ? bulkApprovalPreview(project.id, ids) : Promise.resolve(null),
  ]);
  return { ...list, bulk: { action, ids, preview, approval } };
});

export const head = defineHead(() => ({ title: 'テストケース一覧' }));

export const actions = {
  execute: defineHandler(async (c) => {
    const { user, project } = await requirePageProjectContext(c, 'testcase.write');
    const body = await readForm(c);
    // Back to the list the selection was made on (same filters and page).
    const from = listContext(parseListContext(formString(body, 'from')));
    const parsed = bulkInput.safeParse({ ids: formStrings(body, 'ids[]'), action: formString(body, 'action') });
    if (!parsed.success) {
      return c.redirect(listUrlFromContext(project.id, from), 303);
    }
    const actor = historyActor({ kind: 'user', user });
    // I-41: the stale / drift drafts are left out of an approval unless the box was ticked. Which ids
    // those are is decided by bulkActionFromPage from the rows at execution time, not by the form.
    const includeFlagged = formString(body, 'include_flagged') === '1';
    const result = await bulkActionFromPage(project.id, parsed.data.ids, parsed.data.action, actor, { includeFlagged });
    const qs = new URLSearchParams(from);
    qs.set('flash', 'bulk_result');
    qs.set('action', parsed.data.action);
    qs.set('updated', String(result.updated));
    qs.set('skipped', String(result.skipped));
    qs.set('errors', String(result.errors.length));
    if (result.excluded > 0) {
      qs.set('excluded', String(result.excluded));
    }
    return c.redirect(`${projectUrls(project.id).testcases}?${qs.toString()}`, 303);
  }),
};

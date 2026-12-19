import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { BULK_ACTIONS } from '../../../../src/schemas/enums';
import { bulkResultFlash, countParam, fixedFlash } from '../../../../src/ui/flash';
import { pickEnum, setFlash } from '../../../../src/ui/server/page';
import { requirePageProjectContext } from '../../../../src/ui/server/project';
import { testCaseListData } from '../../../../src/ui/server/testcase-list';

export type Props = InferProps<typeof loader>;

/** S-08 (every signed-in role; selection and bulk actions for editors and admins). */
export const loader = defineHandler(async (c) => {
  const { project } = await requirePageProjectContext(c);
  const key = c.req.query('flash');
  const action = pickEnum(c.req.query('action'), BULK_ACTIONS);
  setFlash(
    c,
    key === 'bulk_result' && action
      ? bulkResultFlash(
          action,
          countParam(c.req.query('updated')),
          countParam(c.req.query('skipped')),
          countParam(c.req.query('errors')),
          countParam(c.req.query('excluded')),
        )
      : fixedFlash(key),
  );
  return testCaseListData(c, project);
});

export const head = defineHead(() => ({ title: 'テストケース一覧' }));

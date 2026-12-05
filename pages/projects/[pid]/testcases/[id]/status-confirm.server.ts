import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { canTransition } from '../../../../../src/domain/testcase-rules';
import { STATUSES } from '../../../../../src/schemas/enums';
import { historyActor } from '../../../../../src/server/auth/guards';
import { updateTestCase } from '../../../../../src/server/testcases';
import { formString, pickEnum, readForm } from '../../../../../src/ui/server/page';
import { requirePageTestCase } from '../../../../../src/ui/server/testcase';
import { statusChangeSpec } from '../../../../../src/ui/status-change';
import { testCaseUrls } from '../../../../../src/ui/urls';

export type Props = InferProps<typeof loader>;

/** Status change confirmation over the detail page (`?to=`; editor and up). */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c, 'testcase.write');
  const to = pickEnum(c.req.query('to'), STATUSES);
  if (!to || to === tc.status || !canTransition(tc.status, to)) {
    return c.redirect(testCaseUrls(project.id, tc.id).detail, 302);
  }
  const { flash: _flash, ...spec } = statusChangeSpec(tc.status, to);
  return { project, tc, to, spec };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

export const actions = {
  changeStatus: defineHandler(async (c) => {
    const { user, project, tc } = await requirePageTestCase(c, 'testcase.write');
    const detail = testCaseUrls(project.id, tc.id).detail;
    const body = await readForm(c);
    const to = pickEnum(formString(body, 'to'), STATUSES);
    const version = Number(formString(body, 'version'));
    if (!to || !canTransition(tc.status, to)) {
      return c.redirect(`${detail}?flash=testcase_status_invalid`, 303);
    }
    if (to === tc.status) {
      return c.redirect(detail, 303);
    }
    const actor = historyActor({ kind: 'user', user });
    const result = await updateTestCase(project.id, tc.id, actor, Number.isInteger(version) ? version : -1, {
      status: to,
    });
    if (result.kind === 'not_found') {
      return c.redirect(detail, 303);
    }
    if (result.kind === 'invalid_transition') {
      return c.redirect(`${detail}?flash=testcase_status_invalid`, 303);
    }
    if (result.kind === 'conflict') {
      return c.redirect(`${detail}?flash=occ_conflict`, 303);
    }
    return c.redirect(`${detail}?flash=${statusChangeSpec(tc.status, to).flash}`, 303);
  }),
};

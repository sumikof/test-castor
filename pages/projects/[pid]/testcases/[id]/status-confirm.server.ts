import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { canTransition } from '../../../../../src/domain/testcase-rules';
import { STATUSES } from '../../../../../src/schemas/enums';
import { historyActor } from '../../../../../src/server/auth/guards';
import { updateTestCase } from '../../../../../src/server/testcases';
import { formString, pickEnum, readForm } from '../../../../../src/ui/server/page';
import {
  contextOf,
  loadQueue,
  loadTrace,
  nextInQueue,
  queueStepUrl,
  requirePageTestCase,
  validNext,
} from '../../../../../src/ui/server/testcase';
import { statusChangeSpec } from '../../../../../src/ui/status-change';
import { listContext, parseListContext, withContext, withSearch } from '../../../../../src/ui/testcase-list';
import { testCaseUrls } from '../../../../../src/ui/urls';

export type Props = InferProps<typeof loader>;

/** `base` pairs plus `flash` (when given) as a query string. */
function redirectQuery(base: Array<[string, string]>, flash?: string): URLSearchParams {
  const params = new URLSearchParams(base);
  if (flash) {
    params.set('flash', flash);
  }
  return params;
}

/**
 * Status change confirmation over the detail page (`?to=`; editor and up). `?from=` keeps the list
 * context; `?next=` (approval only) is 「承認して次へ」: after the change the redirect opens that case
 * (or the list, `next=list`). `next` must be a case id of the project: the redirect is built from it,
 * never taken from the request. Archiving with a list context (I-20) continues the same way: the
 * redirect opens the next case of that queue (or the list at its end), read after the change.
 */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c, 'testcase.write');
  const from = contextOf(c);
  const to = pickEnum(c.req.query('to'), STATUSES);
  if (!to || to === tc.status || !canTransition(tc.status, to)) {
    return c.redirect(withContext(testCaseUrls(project.id, tc.id).detail, from), 302);
  }
  const next =
    to === 'approved'
      ? await validNext(project.id, c.req.query('next'))
      : to === 'archived'
        ? await nextInQueue(tc, from)
        : null;
  const { flash: _flash, ...spec } = statusChangeSpec(tc.status, to, tc.ownership, tc.mirrorOrigin);
  // The page under the dialog is the detail page as it was (queue bar, 観測 trace), not a variant (C2 #8).
  const [queue, trace] = await Promise.all([from === '' ? undefined : loadQueue(tc, from), loadTrace(tc)]);
  return { project, tc, to, spec, from, next, queue, trace };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

export const actions = {
  changeStatus: defineHandler(async (c) => {
    const { user, project, tc } = await requirePageTestCase(c, 'testcase.write');
    const body = await readForm(c);
    const from = listContext(parseListContext(formString(body, 'from')));
    // Redirect targets keep the list context (a case: `?from=`; the list: its own query) plus the flash.
    const fromPair: Array<[string, string]> = from === '' ? [] : [['from', from]];
    const caseUrl = (id: string, flash?: string) =>
      withSearch(testCaseUrls(project.id, id).detail, redirectQuery(fromPair, flash));
    const detail = caseUrl(tc.id);
    const to = pickEnum(formString(body, 'to'), STATUSES);
    const version = Number(formString(body, 'version'));
    if (!to || !canTransition(tc.status, to)) {
      return c.redirect(caseUrl(tc.id, 'testcase_status_invalid'), 303);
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
      return c.redirect(caseUrl(tc.id, 'testcase_status_invalid'), 303);
    }
    if (result.kind === 'conflict') {
      return c.redirect(caseUrl(tc.id, 'occ_conflict'), 303);
    }
    const flash = statusChangeSpec(tc.status, to).flash;
    const next =
      to === 'approved'
        ? await validNext(project.id, formString(body, 'next'))
        : to === 'archived'
          ? await nextInQueue(result.testCase, from)
          : null;
    return c.redirect(next === null ? caseUrl(tc.id, flash) : queueStepUrl(project.id, from, next, flash), 303);
  }),
};

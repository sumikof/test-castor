import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { historyActor } from '../../../../../src/server/auth/guards';
import { adoptObservation } from '../../../../../src/server/testcases';
import { formString, readForm } from '../../../../../src/ui/server/page';
import { reviewedObservationOf } from '../../../../../src/ui/server/testcase';
import {
  contextOf,
  loadQueue,
  loadTab,
  loadTrace,
  nextInQueue,
  queueStepUrl,
  requirePageTestCase,
} from '../../../../../src/ui/server/testcase';
import { listContext, parseListContext, withContext } from '../../../../../src/ui/testcase-list';
import { testCaseUrls } from '../../../../../src/ui/urls';

export type Props = InferProps<typeof loader>;

/**
 * 「観測内容を採用」 confirmation over the Diff tab (editor and up; I-08): the case's Given / When / Then /
 * parameters become the reviewed observation's and its drift is accepted (`adoptObservation`), in one
 * batch (I-27). The form pins the observation and the case version shown here: if a newer observation
 * arrived or the case changed meanwhile, nothing is written and the Diff tab says so. Without drift
 * (or without an observation to adopt) back to the tab. With a list context the redirect continues
 * the queue like the drift acceptance (I-20).
 */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c, 'testcase.write');
  const from = contextOf(c);
  const diffTab = withContext(testCaseUrls(project.id, tc.id).tab('diff'), from);
  if (!tc.drift) {
    return c.redirect(diffTab, 302);
  }
  // The page under the dialog is the Diff tab as it was: queue bar and 観測 trace included (c3-tech #7).
  const [tabData, next, queue, trace] = await Promise.all([
    loadTab(c, tc, 'diff'),
    nextInQueue(tc, from),
    from === '' ? undefined : loadQueue(tc, from),
    loadTrace(tc),
  ]);
  if (tabData.tab !== 'diff' || !tabData.diff.latest) {
    return c.redirect(diffTab, 302);
  }
  return { project, tc, tabData, latest: tabData.diff.latest, now: tabData.now, from, next, queue, trace };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

export const actions = {
  adopt: defineHandler(async (c) => {
    const { user, project, tc } = await requirePageTestCase(c, 'testcase.write');
    const body = await readForm(c);
    const from = listContext(parseListContext(formString(body, 'from')));
    const diffTab = withContext(testCaseUrls(project.id, tc.id).tab('diff'), from);
    const actor = historyActor({ kind: 'user', user });
    const result = await adoptObservation(project.id, tc.id, actor, reviewedObservationOf(body));
    if (result.kind === 'ok') {
      const next = await nextInQueue(result.testCase, from);
      if (next !== null) {
        return c.redirect(queueStepUrl(project.id, from, next, 'testcase_observation_adopted'), 303);
      }
    }
    const flash =
      result.kind === 'ok'
        ? 'testcase_observation_adopted'
        : result.kind === 'no_drift'
          ? 'testcase_no_drift'
          : result.kind === 'observation_changed'
            ? 'testcase_observation_changed'
            : result.kind === 'not_found'
              ? null
              : 'occ_conflict';
    return c.redirect(flash ? `${diffTab}&flash=${flash}` : diffTab, 303);
  }),
};

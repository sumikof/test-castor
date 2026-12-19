import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { historyActor } from '../../../../../src/server/auth/guards';
import { acceptFingerprint, updateAndAcceptObservation } from '../../../../../src/server/testcases';
import { formString, readForm } from '../../../../../src/ui/server/page';
import {
  contextOf,
  loadDriftObservation,
  loadQueue,
  loadTab,
  loadTrace,
  nextInQueue,
  queueStepUrl,
  requirePageTestCase,
  reviewedObservationOf,
} from '../../../../../src/ui/server/testcase';
import { listContext, parseListContext, withContext } from '../../../../../src/ui/testcase-list';
import { testCaseUrls } from '../../../../../src/ui/urls';

export type Props = InferProps<typeof loader>;

/**
 * Drift acceptance confirmation over the diff tab (editor and up); without drift back to the tab.
 * With a list context (`from`) the accepted case leaves the queue: the redirect opens the next case
 * of that queue, or the list at its end (I-20). Without one it stays on the Diff tab. The form pins the
 * observation shown (hidden `observation`, `version`): only that fingerprint is accepted, and a newer
 * observation or a changed case writes nothing (`updateAndAcceptObservation` with no field change;
 * the same single `status_changed` entry and version + 1 as `acceptFingerprint`, I-27).
 */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c, 'testcase.write');
  const from = contextOf(c);
  if (!tc.drift) {
    return c.redirect(withContext(testCaseUrls(project.id, tc.id).tab('diff'), from), 302);
  }
  // The page under the dialog is the Diff tab as it was: queue bar and 観測 trace included (c3-tech #7).
  const [tabData, next, queue, trace] = await Promise.all([
    loadTab(c, tc, 'diff'),
    nextInQueue(tc, from),
    from === '' ? undefined : loadQueue(tc, from),
    loadTrace(tc),
  ]);
  return { project, tc, tabData, from, next, queue, trace };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

export const actions = {
  accept: defineHandler(async (c) => {
    const { user, project, tc } = await requirePageTestCase(c, 'testcase.write');
    const body = await readForm(c);
    const from = listContext(parseListContext(formString(body, 'from')));
    const diffTab = withContext(testCaseUrls(project.id, tc.id).tab('diff'), from);
    const actor = historyActor({ kind: 'user', user });
    const reviewed = reviewedObservationOf(body);
    // A drift without a committed observation (none was shown) keeps the legacy acceptance, which
    // leaves the fingerprint as it is; if one has arrived since, it was not reviewed.
    const result =
      reviewed.observationId !== ''
        ? await updateAndAcceptObservation(project.id, tc.id, actor, reviewed, {})
        : (await loadDriftObservation(tc))
          ? ({ kind: 'observation_changed' } as const)
          : await acceptFingerprint(project.id, tc.id, actor, reviewed.version);
    if (result.kind === 'ok') {
      const next = await nextInQueue(result.testCase, from);
      if (next !== null) {
        return c.redirect(queueStepUrl(project.id, from, next, 'testcase_drift_accepted'), 303);
      }
    }
    const flash =
      result.kind === 'no_drift'
        ? 'testcase_no_drift'
        : result.kind === 'observation_changed'
          ? 'testcase_observation_changed'
          : result.kind === 'not_found'
            ? null
            : result.kind === 'ok'
              ? 'testcase_drift_accepted'
              : 'occ_conflict';
    return c.redirect(flash ? `${diffTab}&flash=${flash}` : diffTab, 303);
  }),
};

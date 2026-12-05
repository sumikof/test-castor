import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { historyActor } from '../../../../../src/server/auth/guards';
import { acceptFingerprint } from '../../../../../src/server/testcases';
import { formString, readForm } from '../../../../../src/ui/server/page';
import { loadTab, requirePageTestCase } from '../../../../../src/ui/server/testcase';
import { testCaseUrls } from '../../../../../src/ui/urls';

export type Props = InferProps<typeof loader>;

/** Drift acceptance confirmation over the diff tab (editor and up); without drift back to the tab. */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c, 'testcase.write');
  if (!tc.drift) {
    return c.redirect(testCaseUrls(project.id, tc.id).tab('diff'), 302);
  }
  return { project, tc, tabData: await loadTab(c, tc, 'diff') };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

export const actions = {
  accept: defineHandler(async (c) => {
    const { user, project, tc } = await requirePageTestCase(c, 'testcase.write');
    const diffTab = testCaseUrls(project.id, tc.id).tab('diff');
    const version = Number(formString(await readForm(c), 'version'));
    const actor = historyActor({ kind: 'user', user });
    const result = await acceptFingerprint(project.id, tc.id, actor, Number.isInteger(version) ? version : -1);
    const flash =
      result.kind === 'no_drift'
        ? 'testcase_no_drift'
        : result.kind === 'conflict'
          ? 'occ_conflict'
          : result.kind === 'not_found'
            ? null
            : 'testcase_drift_accepted';
    return c.redirect(flash ? `${diffTab}&flash=${flash}` : diffTab, 303);
  }),
};

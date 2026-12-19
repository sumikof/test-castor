import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { listHistory, listIdentities } from '../../../../../src/server/testcases';
import { setQueryFlash } from '../../../../../src/ui/server/page';
import {
  contextOf,
  loadQueue,
  loadTab,
  loadTrace,
  requirePageTestCase,
  tabOf,
} from '../../../../../src/ui/server/testcase';

export type Props = InferProps<typeof loader>;

/**
 * S-10/12/13/14: the detail page; `?tab=` selects the panel (deep-linkable, works without JS) and
 * `?from=` names the list it was opened from (its review queue: 残り N 件, 前へ / 次へ, 承認して次へ).
 * Without `from` (opened directly or from the unfiltered list) there is no queue: no queue bar and
 * none of its reads (I-33/I-34); 承認して次へ then returns to the list.
 */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c);
  setQueryFlash(c);
  const from = contextOf(c);
  const tabData = await loadTab(c, tc, tabOf(c));
  // Tab counts (read-only): reuse the active tab's rows, else count them. The identity rows also give
  // the header's 観測 trace (when the case was last observed).
  const [history, identityRows, queue] = await Promise.all([
    tabData.tab === 'history'
      ? tabData.history.total
      : listHistory(tc.projectId, tc.id, { limit: 1 }).then((page) => page?.total ?? 0),
    tabData.tab === 'identities' ? tabData.identities : listIdentities(tc.projectId, tc.id).then((rows) => rows ?? []),
    from === '' ? undefined : loadQueue(tc, from),
  ]);
  // A completed action lands here with a flash: in a queue its primary action gets `autofocus` (I-33),
  // otherwise the h1 (I-36).
  const landed = c.req.query('flash') !== undefined;
  const focusPrimary = from !== '' && landed;
  const trace = await loadTrace(tc, identityRows);
  return {
    project,
    tc,
    tabData,
    counts: { history, identities: identityRows.length },
    from,
    queue,
    trace,
    focusPrimary,
    landed,
  };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

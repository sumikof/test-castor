import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { setQueryFlash } from '../../../../../src/ui/server/page';
import { loadTab, requirePageTestCase, tabOf } from '../../../../../src/ui/server/testcase';

export type Props = InferProps<typeof loader>;

/** S-10/12/13/14: the detail page; `?tab=` selects the panel (deep-linkable, works without JS). */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c);
  setQueryFlash(c);
  return { project, tc, tabData: await loadTab(c, tc, tabOf(c)) };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

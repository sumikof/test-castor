import { DetailShell, TabPanel } from '../../../../../src/ui/components/testcase-detail';
import type { Props } from './index.server';

export default function TestCaseDetail({ project, tc, tabData }: Props) {
  return (
    <DetailShell project={project} tc={tc} activeTab={tabData.tab}>
      <TabPanel tc={tc} data={tabData} />
    </DetailShell>
  );
}

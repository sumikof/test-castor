import { DetailShell, TabPanel } from '../../../../../src/ui/components/testcase-detail';
import type { Props } from './index.server';

export default function TestCaseDetail({
  project,
  tc,
  tabData,
  counts,
  from,
  queue,
  trace,
  focusPrimary,
  landed,
}: Props) {
  return (
    <DetailShell
      project={project}
      tc={tc}
      activeTab={tabData.tab}
      counts={counts}
      from={from}
      queue={queue}
      trace={trace}
      focusPrimary={focusPrimary}
      landed={landed}
    >
      <TabPanel tc={tc} data={tabData} />
    </DetailShell>
  );
}

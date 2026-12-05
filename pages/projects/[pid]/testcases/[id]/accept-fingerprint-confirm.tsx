import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../../src/ui/components/dialog';
import { DetailShell, TabPanel } from '../../../../../src/ui/components/testcase-detail';
import { testCaseUrls } from '../../../../../src/ui/urls';
import type { Props } from './accept-fingerprint-confirm.server';

export default function AcceptFingerprintConfirm({ project, tc, tabData }: Props) {
  const diffTab = testCaseUrls(project.id, tc.id).tab('diff');
  return (
    <DetailShell
      project={project}
      tc={tc}
      activeTab="diff"
      dialog={
        <Dialog testId="dialog-confirm-accept-fp" title="drift の解消" closeHref={diffTab}>
          <p>最新の観測を正として受け入れ、drift を解消しますか？</p>
          <form method="post" action="?accept" data-testid="accept-fingerprint-confirm-form">
            <input type="hidden" name="version" value={tc.version} />
            <DialogActions>
              <CancelLink href={diffTab} testId="btn-dialog-cancel" />
              <SubmitButton testId="btn-dialog-confirm">解消する</SubmitButton>
            </DialogActions>
          </form>
        </Dialog>
      }
    >
      <TabPanel tc={tc} data={tabData} />
    </DetailShell>
  );
}

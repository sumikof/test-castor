import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../../src/ui/components/dialog';
import { BasicInfoView, DetailShell } from '../../../../../src/ui/components/testcase-detail';
import { testCaseUrls } from '../../../../../src/ui/urls';
import type { Props } from './status-confirm.server';

export default function StatusConfirm({ project, tc, to, spec }: Props) {
  const detail = testCaseUrls(project.id, tc.id).detail;
  return (
    <DetailShell
      project={project}
      tc={tc}
      activeTab="basic-info"
      pendingStatus={to}
      dialog={
        <Dialog testId={spec.testId} title={spec.title} closeHref={detail}>
          <p>{spec.body}</p>
          <form method="post" action="?changeStatus" data-testid="status-confirm-form">
            <input type="hidden" name="to" value={to} />
            <input type="hidden" name="version" value={tc.version} />
            <DialogActions>
              <CancelLink href={detail} testId="btn-dialog-cancel" />
              <SubmitButton testId="btn-dialog-confirm">{spec.confirmLabel}</SubmitButton>
            </DialogActions>
          </form>
        </Dialog>
      }
    >
      <BasicInfoView tc={tc} />
    </DetailShell>
  );
}

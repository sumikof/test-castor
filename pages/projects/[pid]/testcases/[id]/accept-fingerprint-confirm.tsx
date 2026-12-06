import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../../src/ui/components/dialog';
import {
  DRIFT_RESOLVE_LABEL,
  DetailShell,
  QueueAdvanceNote,
  TabPanel,
  detailUrls,
  queueStepLabel,
} from '../../../../../src/ui/components/testcase-detail';
import type { Props } from './accept-fingerprint-confirm.server';

export default function AcceptFingerprintConfirm({ project, tc, tabData, from, next, queue, trace }: Props) {
  const diffTab = detailUrls(tc, from).tab('diff');
  return (
    <DetailShell
      project={project}
      tc={tc}
      activeTab="diff"
      from={from}
      queue={queue}
      trace={trace}
      dialog={
        <Dialog
          testId="dialog-confirm-accept-fp"
          title={DRIFT_RESOLVE_LABEL}
          closeHref={diffTab}
          description={
            <>
              <p>最新の観測を確認済みとし、drift を解消しますか？</p>
              <p className="dialog-subject">{tc.title}</p>
              <ul className="dialog-list">
                <li>{tc.mirrorOrigin ?? 'エージェント'} の最新の観測の fingerprint を採用します</li>
                <li>テストケースの内容（canonical）は変わりません。必要なら先に編集してください</li>
                <li>drift マーカーが外れます</li>
                <QueueAdvanceNote next={next} verb="解消" />
              </ul>
            </>
          }
        >
          <form method="post" action="?accept" data-testid="accept-fingerprint-confirm-form">
            <input type="hidden" name="version" value={tc.version} />
            {tabData.tab === 'diff' && tabData.diff.latest && (
              <input type="hidden" name="observation" value={tabData.diff.latest.id} />
            )}
            {from !== '' && <input type="hidden" name="from" value={from} />}
            <DialogActions>
              <CancelLink href={diffTab} testId="btn-dialog-cancel" />
              <SubmitButton testId="btn-dialog-confirm" initialFocus>
                {queueStepLabel(DRIFT_RESOLVE_LABEL, next)}
              </SubmitButton>
            </DialogActions>
          </form>
        </Dialog>
      }
    >
      <TabPanel tc={tc} data={tabData} />
    </DetailShell>
  );
}

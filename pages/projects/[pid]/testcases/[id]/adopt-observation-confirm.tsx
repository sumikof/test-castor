import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../../src/ui/components/dialog';
import {
  ADOPT_OBSERVATION_LABEL,
  DetailShell,
  QueueAdvanceNote,
  TabPanel,
  changedFieldLabels,
  detailUrls,
  queueStepLabel,
} from '../../../../../src/ui/components/testcase-detail';
import { RelativeTime } from '../../../../../src/ui/components/time';
import type { Props } from './adopt-observation-confirm.server';

export default function AdoptObservationConfirm({
  project,
  tc,
  tabData,
  latest,
  now,
  from,
  next,
  queue,
  trace,
}: Props) {
  const diffTab = detailUrls(tc, from).tab('diff');
  const changed = changedFieldLabels(latest.diff);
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
          testId="dialog-confirm-adopt-observation"
          title={ADOPT_OBSERVATION_LABEL}
          closeHref={diffTab}
          description={
            <>
              <p>最新の観測の内容で現在の仕様を上書きし、drift を解消しますか？</p>
              <p className="dialog-subject">{tc.title}</p>
              <ul className="dialog-list">
                <li data-testid="adopt-observation-fields">
                  {changed.length > 0
                    ? `${changed.join('・')} を ${latest.origin} の最新の観測（`
                    : `内容は ${latest.origin} の最新の観測（`}
                  <RelativeTime at={latest.observedAt} now={now} />
                  {changed.length > 0 ? '）の内容に置き換えます' : '）と同じです。fingerprint だけを採用します'}
                </li>
                <li>タイトル・対象・カテゴリ・タグは変わりません。変更は変更履歴に記録されます</li>
                <li>fingerprint を採用し、drift マーカーが外れます</li>
                <QueueAdvanceNote next={next} verb="採用" />
              </ul>
            </>
          }
        >
          <form method="post" action="?adopt" data-testid="adopt-observation-confirm-form">
            <input type="hidden" name="version" value={tc.version} />
            <input type="hidden" name="observation" value={latest.id} />
            {from !== '' && <input type="hidden" name="from" value={from} />}
            <DialogActions>
              <CancelLink href={diffTab} testId="btn-dialog-cancel" />
              <SubmitButton testId="btn-dialog-confirm" initialFocus>
                {queueStepLabel(ADOPT_OBSERVATION_LABEL, next)}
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

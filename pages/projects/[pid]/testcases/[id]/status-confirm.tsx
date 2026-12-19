import { Link } from '@void/react';
import {
  CancelLink,
  Dialog,
  DialogActions,
  SubmitButton,
  initialFocusProps,
} from '../../../../../src/ui/components/dialog';
import { BasicInfoView, DetailShell, detailUrls } from '../../../../../src/ui/components/testcase-detail';
import { approvalWarnings } from '../../../../../src/ui/status-change';
import { QUEUE_END } from '../../../../../src/ui/testcase-list';
import type { Props } from './status-confirm.server';

export default function StatusConfirm({ project, tc, to, spec, from, next, queue, trace }: Props) {
  const urls = detailUrls(tc, from);
  const detail = urls.detail;
  const advance = next !== null;
  // 承認して次へ / アーカイブして次へ: the step continues the queue the case was opened from (I-20).
  const verb = to === 'archived' ? 'アーカイブ' : '承認';
  const confirmLabel = !advance ? spec.confirmLabel : next === QUEUE_END ? `${verb}して一覧へ` : `${verb}して次へ`;
  // I-28 / I-36: approving keeps a drift or a stale state; say so (approval stays possible, the rule is
  // unchanged). With a warning, focus starts on the first warning's safe step (Enter → Enter in a
  // review queue must not approve a warned case) and the confirm button is not the black primary.
  const warnings = approvalWarnings(tc, to);
  const origin = tc.mirrorOrigin ?? 'エージェント';
  const warned = warnings.length > 0;
  return (
    <DetailShell
      project={project}
      tc={tc}
      activeTab="basic-info"
      pendingStatus={to}
      from={from}
      queue={queue}
      trace={trace}
      dialog={
        <Dialog
          testId={spec.testId}
          title={spec.title}
          closeHref={detail}
          tone={spec.danger ? 'danger' : 'default'}
          description={
            <>
              <p>{spec.body}</p>
              <p className="dialog-subject">{tc.title}</p>
              {warnings.includes('drift') && (
                <div className="banner banner-warn" data-testid="status-confirm-drift-warning">
                  <span className="banner-body">
                    <span className="dot" aria-hidden="true" />
                    <span>
                      <strong>drift が未解消です:</strong> {origin} の最新の観測はこの仕様と異なります。承認しても drift
                      は残ります。
                      <Link
                        href={urls.tab('diff')}
                        className="btn-text"
                        data-testid="status-confirm-review-diff"
                        {...(warnings[0] === 'drift' ? initialFocusProps : {})}
                      >
                        先に差分を確認
                      </Link>
                    </span>
                  </span>
                </div>
              )}
              {warnings.includes('stale') && (
                <div className="banner banner-stale" data-testid="status-confirm-stale-warning">
                  <span className="banner-body">
                    <span className="dot" aria-hidden="true" />
                    <span>
                      <strong>stale です:</strong> {origin}{' '}
                      の最新の同期で、このテストケースの識別子が観測されませんでした（対象のテストが削除・移動された可能性があります）。承認しても
                      stale は残ります。不要ならアーカイブしてください。
                      <Link
                        href={urls.tab('identities')}
                        className="btn-text"
                        data-testid="status-confirm-review-identity"
                        {...(warnings[0] === 'stale' ? initialFocusProps : {})}
                      >
                        Identity を確認
                      </Link>
                    </span>
                  </span>
                </div>
              )}
              {(spec.notes.length > 0 || advance) && (
                <ul className="dialog-list">
                  {spec.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                  {advance && (
                    <li data-testid="status-confirm-advance">
                      {next === QUEUE_END
                        ? `${verb}後、一覧に戻ります（最後のケースです）`
                        : `${verb}後、一覧の次のテストケースを開きます`}
                    </li>
                  )}
                </ul>
              )}
            </>
          }
        >
          <form method="post" action="?changeStatus" data-testid="status-confirm-form">
            <input type="hidden" name="to" value={to} />
            <input type="hidden" name="version" value={tc.version} />
            {from !== '' && <input type="hidden" name="from" value={from} />}
            {to === 'approved' && next !== null && <input type="hidden" name="next" value={next} />}
            <DialogActions>
              <CancelLink href={detail} testId="btn-dialog-cancel" />
              <SubmitButton
                testId="btn-dialog-confirm"
                variant={spec.danger ? 'danger' : warned ? 'warn' : 'primary'}
                initialFocus={!warned}
              >
                {confirmLabel}
              </SubmitButton>
            </DialogActions>
          </form>
        </Dialog>
      }
    >
      <BasicInfoView tc={tc} />
    </DetailShell>
  );
}

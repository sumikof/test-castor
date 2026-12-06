import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../src/ui/components/dialog';
import { TestCaseListPage } from '../../../../src/ui/components/testcase-list';
import type { BulkAction } from '../../../../src/schemas/enums';
import { BULK_ACTION_LABEL } from '../../../../src/ui/format';
import { listContext, listUrl } from '../../../../src/ui/testcase-list';
import type { Props } from './bulk-confirm.server';

type Approval = NonNullable<Props['bulk']['approval']>;

/** 「stale 2 件・drift 1 件」 (a draft with both counts in each). */
const flaggedBreakdown = (a: Approval) =>
  [a.stale > 0 ? `stale ${a.stale} 件` : '', a.drift > 0 ? `drift ${a.drift} 件` : ''].filter(Boolean).join('・');

/**
 * I-41: the selected drafts an approval would keep stale or drifted (the single confirmation's
 * warnings, `approvalFlags`). They are left out unless the box below is ticked.
 */
function FlaggedNotice({ approval }: { approval: Approval }) {
  if (approval.flagged === 0) {
    return null;
  }
  return (
    <div className="banner banner-warn" data-testid="bulk-confirm-warning-flagged">
      <span className="banner-body">
        <span className="dot" aria-hidden="true" />
        <span>
          <strong>未解消の下書き:</strong> 選択中の下書きのうち {flaggedBreakdown(approval)}
          は、承認しても stale（観測から消えたまま）・drift（観測との差分が残ったまま）が解消しません。
          <strong data-testid="bulk-confirm-flagged-count">この {approval.flagged} 件は承認から除外します。</strong>
          先に詳細で確認してください。
        </span>
      </span>
    </div>
  );
}

/**
 * What the action changes besides the status, as one notice (c3-design #7: not small grey text).
 * Approving hands machine-owned drafts to people: the notice names the agents whose updates stop
 * (counted over the drafts the default approval changes, c4-tech #6).
 */
function BulkNotice({ action, approval }: { action: BulkAction; approval: Approval | null }) {
  const machine = approval?.machine;
  if (action === 'approve' && machine && machine.count > 0) {
    const agents = machine.origins.length > 0 ? machine.origins.join('・') : 'エージェント';
    return (
      <div className="banner banner-warn" data-testid="bulk-confirm-notice">
        <span className="banner-body">
          <span className="dot" aria-hidden="true" />
          <span>
            <strong>所有の移転:</strong>{' '}
            <span data-testid="bulk-confirm-warning-ownership">
              所有権が machine の {machine.count} 件は human に遷移します。
            </span>
            <span data-testid="bulk-confirm-warning-auto-update">以後 {agents} による自動更新が停止します。</span>
          </span>
        </span>
      </div>
    );
  }
  if (action === 'approve') {
    return (
      <div className="banner banner-info" data-testid="bulk-confirm-notice">
        <span className="banner-body">
          <span className="dot" aria-hidden="true" />
          <span>
            <span data-testid="bulk-confirm-warning-ownership">
              承認する中に machine 所有のテストケースはありません。
            </span>
            <span data-testid="bulk-confirm-warning-auto-update">所有と自動更新は変わりません。</span>
          </span>
        </span>
      </div>
    );
  }
  return (
    <div className="banner banner-info" data-testid="bulk-confirm-notice">
      <span className="banner-body">
        <span className="dot" aria-hidden="true" />
        {action === 'archive' ? (
          <span data-testid="bulk-confirm-warning-archive">
            アーカイブしてもデータは削除されません。archived フィルタから確認・復帰できます。
          </span>
        ) : (
          <span data-testid="bulk-confirm-warning-restore">draft に戻り、再レビューが必要になります。</span>
        )}
      </span>
    </div>
  );
}

/**
 * I-41: the plain checkbox that includes the flagged drafts (no JavaScript needed; the server decides
 * which drafts are flagged when it runs). The extra machine-owned drafts it would hand over are named.
 */
function IncludeFlagged({ approval }: { approval: Approval }) {
  const extraMachine = approval.machineWithFlagged.count - approval.machine.count;
  return (
    <label className="bulk-include-flagged">
      <input type="checkbox" name="include_flagged" value="1" data-testid="bulk-confirm-include-flagged" />
      <span>
        stale / drift の下書きも承認する
        <span className="bulk-include-flagged-note">
          {flaggedBreakdown(approval)}が残ったまま approved になります
          {extraMachine > 0 && `（machine 所有の ${extraMachine} 件も human に遷移）`}
        </span>
      </span>
    </label>
  );
}

export default function BulkConfirm({ bulk, ...list }: Props) {
  const query = { filters: list.filters, cursor: list.cursor ?? undefined, limit: list.limit };
  const back = listUrl(list.project.id, query);
  const from = listContext(query);
  const label = BULK_ACTION_LABEL[bulk.action];
  const danger = bulk.action === 'archive';
  const others = bulk.ids.length - bulk.preview.length;
  // I-41: stale / drift drafts are left out of an approval by default; the button says how many.
  const flagged = bulk.approval?.flagged ?? 0;
  return (
    // The list behind the dialog shows the same rows ticked, as the user left them.
    <TestCaseListPage {...list} selectedIds={bulk.ids}>
      <Dialog
        testId="bulk-confirm-dialog"
        title="一括操作の確認"
        titleTestId="bulk-confirm-title"
        closeHref={back}
        closeTestId="bulk-confirm-close"
        tone={danger ? 'danger' : 'default'}
        description={
          <>
            <p className="bulk-confirm-lead">
              <span data-testid="bulk-confirm-count">{bulk.ids.length} 件のテストケースを</span>
              <span data-testid="bulk-confirm-action-name">「{label}」</span>しますか？
            </p>
            {bulk.preview.length > 0 && (
              <div className="dialog-subject bulk-confirm-targets">
                <ul aria-label="対象のテストケース">
                  {bulk.preview.map((tc) => (
                    <li key={tc.id}>{tc.title}</li>
                  ))}
                </ul>
                {others > 0 && <p className="bulk-confirm-more">ほか {others} 件</p>}
              </div>
            )}
            {bulk.approval && <FlaggedNotice approval={bulk.approval} />}
            <BulkNotice action={bulk.action} approval={bulk.approval} />
          </>
        }
      >
        <form method="post" action="?execute" className="bulk-confirm-form" data-testid="bulk-confirm-form">
          <input type="hidden" name="action" value={bulk.action} />
          {/* The list query, so the result lands on the same filters and page. */}
          {from !== '' && <input type="hidden" name="from" value={from} />}
          {bulk.ids.map((id) => (
            <input key={id} type="hidden" name="ids[]" value={id} />
          ))}
          {bulk.approval && flagged > 0 && <IncludeFlagged approval={bulk.approval} />}
          <DialogActions>
            <CancelLink href={back} testId="bulk-confirm-cancel" />
            <SubmitButton testId="bulk-confirm-execute" variant={danger ? 'danger' : 'primary'}>
              {flagged > 0 ? (
                // The label follows the checkbox (CSS :has, so without JavaScript too).
                <>
                  <span className="bulk-label-default">
                    {bulk.ids.length - flagged} 件を{label}（stale / drift の {flagged} 件は除外）
                  </span>
                  <span className="bulk-label-all">
                    {bulk.ids.length} 件を{label}（stale / drift を含む）
                  </span>
                </>
              ) : (
                <>
                  {bulk.ids.length} 件を{label}
                </>
              )}
            </SubmitButton>
          </DialogActions>
        </form>
      </Dialog>
    </TestCaseListPage>
  );
}

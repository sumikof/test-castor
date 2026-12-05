import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../src/ui/components/dialog';
import { TestCaseListPage } from '../../../../src/ui/components/testcase-list';
import { BULK_ACTION_LABEL } from '../../../../src/ui/format';
import { listUrl } from '../../../../src/ui/testcase-list';
import type { Props } from './bulk-confirm.server';

const WARNINGS = {
  approve: [
    ['bulk-confirm-warning-ownership', '所有権が machine のテストケースは human に遷移します'],
    ['bulk-confirm-warning-auto-update', '以後 Discovery の自動更新が停止します'],
  ],
  archive: [
    ['bulk-confirm-warning-archive', 'アーカイブしてもデータは削除されません。archived フィルタから確認・復帰できます'],
  ],
  restore: [['bulk-confirm-warning-restore', 'draft に戻り、再レビューが必要になります']],
} as const;

export default function BulkConfirm({ bulk, ...list }: Props) {
  const back = listUrl(list.project.id, { filters: list.filters, cursor: list.cursor ?? undefined, limit: list.limit });
  return (
    <TestCaseListPage {...list}>
      <Dialog testId="bulk-confirm-dialog" title="一括操作の確認" titleTestId="bulk-confirm-title" closeHref={back}>
        <p>
          <span data-testid="bulk-confirm-count">{bulk.ids.length} 件のテストケースを</span>{' '}
          <span data-testid="bulk-confirm-action-name">「{BULK_ACTION_LABEL[bulk.action]}」</span>しますか？
        </p>
        <ul className="bulk-confirm-warnings">
          {WARNINGS[bulk.action].map(([testId, text]) => (
            <li key={testId} data-testid={testId}>
              {text}
            </li>
          ))}
        </ul>
        <form method="post" action="?execute" data-testid="bulk-confirm-form">
          <input type="hidden" name="action" value={bulk.action} />
          {bulk.ids.map((id) => (
            <input key={id} type="hidden" name="ids[]" value={id} />
          ))}
          <DialogActions>
            <CancelLink href={back} testId="bulk-confirm-cancel" />
            <SubmitButton testId="bulk-confirm-execute">実行</SubmitButton>
          </DialogActions>
        </form>
      </Dialog>
    </TestCaseListPage>
  );
}

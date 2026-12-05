// Texts and flash keys of a status change confirmation (legacy statusDialogSpec / statusFlashKey).
import type { Status } from '../schemas/enums';
import type { FlashKey } from './flash';

export interface StatusChangeSpec {
  testId: 'dialog-confirm-archive' | 'dialog-confirm-restore' | 'dialog-confirm-revert' | 'dialog-confirm-approve';
  title: string;
  body: string;
  confirmLabel: string;
  flash: FlashKey;
}

export function statusChangeSpec(from: Status, to: Status): StatusChangeSpec {
  if (to === 'archived') {
    return {
      testId: 'dialog-confirm-archive',
      title: 'アーカイブ',
      body: 'このテストケースをアーカイブしますか？',
      confirmLabel: 'アーカイブ',
      flash: 'testcase_status_archived',
    };
  }
  if (from === 'archived' && to === 'draft') {
    return {
      testId: 'dialog-confirm-restore',
      title: '復帰',
      body: 'このテストケースを復帰しますか？',
      confirmLabel: '復帰',
      flash: 'testcase_status_restored',
    };
  }
  if (from === 'approved' && to === 'draft') {
    return {
      testId: 'dialog-confirm-revert',
      title: 'ステータスの変更',
      body: '承認を取り消し、下書きに戻しますか？',
      confirmLabel: '差し戻し',
      flash: 'testcase_status_reverted',
    };
  }
  return {
    testId: 'dialog-confirm-approve',
    title: 'ステータスの変更',
    body: 'このテストケースを承認しますか？',
    confirmLabel: '承認',
    flash: 'testcase_status_approved',
  };
}

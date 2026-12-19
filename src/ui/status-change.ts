// Texts and flash keys of a status change confirmation (legacy statusDialogSpec / statusFlashKey).
import { approvalFlags } from '../domain/testcase-rules';
import type { ApprovalFlag } from '../domain/testcase-rules';
import type { Ownership, Status } from '../schemas/enums';
import type { FlashKey } from './flash';

export interface StatusChangeSpec {
  testId: 'dialog-confirm-archive' | 'dialog-confirm-restore' | 'dialog-confirm-revert' | 'dialog-confirm-approve';
  title: string;
  body: string;
  /** What else happens (shown as a list under the question). */
  notes: Array<string>;
  confirmLabel: string;
  /** Destructive-leaning confirmation (archive): danger tone and button. */
  danger: boolean;
  flash: FlashKey;
}

/**
 * A human status change of a machine-owned test case hands it over to people (testcase-rules).
 * `origin` is the mirroring agent (「エージェント」 when unknown).
 */
const ownershipNotes = (origin: string | null | undefined) => [
  '所有権が machine から human に変わります',
  `以後 ${origin ?? 'エージェント'} による自動更新が停止します`,
];

export function statusChangeSpec(
  from: Status,
  to: Status,
  ownership?: Ownership,
  origin?: string | null,
): StatusChangeSpec {
  const handover = ownership === 'machine' ? ownershipNotes(origin) : [];
  if (to === 'archived') {
    return {
      testId: 'dialog-confirm-archive',
      title: 'アーカイブ',
      body: 'このテストケースをアーカイブしますか？',
      notes: ['データは削除されません。「復帰」で draft に戻せます', ...handover],
      confirmLabel: 'アーカイブ',
      danger: true,
      flash: 'testcase_status_archived',
    };
  }
  if (from === 'archived' && to === 'draft') {
    return {
      testId: 'dialog-confirm-restore',
      title: '復帰',
      body: 'このテストケースを復帰しますか？',
      notes: ['draft に戻り、再レビューが必要になります', ...handover],
      confirmLabel: '復帰',
      danger: false,
      flash: 'testcase_status_restored',
    };
  }
  if (from === 'approved' && to === 'draft') {
    return {
      testId: 'dialog-confirm-revert',
      title: 'ステータスの変更',
      body: '承認を取り消し、下書きに戻しますか？',
      notes: ['ステータスが approved から draft に戻ります', ...handover],
      confirmLabel: '差し戻し',
      danger: false,
      flash: 'testcase_status_reverted',
    };
  }
  return {
    testId: 'dialog-confirm-approve',
    title: 'ステータスの変更',
    body: 'このテストケースを承認しますか？',
    notes: ['ステータスが draft から approved になります', ...handover],
    confirmLabel: '承認',
    danger: false,
    flash: 'testcase_status_approved',
  };
}

/** What an approval would leave open, warned about on its confirmation (I-28 drift, I-36 stale). */
export type ApprovalWarning = ApprovalFlag;

/**
 * The warnings of a status change confirmation: approving a case with an open drift keeps the drift
 * (I-28); approving a stale case (its identities were not seen by the last sync, e.g. the test was
 * deleted) keeps it stale (I-36). The rule is unchanged (both can be approved); the confirmation says
 * so and starts on the safe step (先に差分を確認 / Identity を確認) instead of the approval.
 */
export function approvalWarnings(tc: { drift: boolean; isStale: boolean }, to: Status): Array<ApprovalWarning> {
  if (to !== 'approved') {
    return [];
  }
  return approvalFlags(tc);
}

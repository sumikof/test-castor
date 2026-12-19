// Flash messages (`?flash=<fixed key>`, feature-inventory §2.0.5). Texts are the legacy texts verbatim.
// Pure module: the loaders resolve a flash (src/ui/server/flash.ts) and the layout only renders it.
import type { BulkAction } from '../schemas/enums';
import { BULK_ACTION_LABEL } from './format';

type FlashKind = 'success' | 'error' | 'warn';

export interface Flash {
  kind: FlashKind;
  text: string;
}

const FLASH_MESSAGES = {
  setup_complete: { kind: 'success', text: 'セットアップが完了しました。ログインしてください' },
  setup_already_complete: { kind: 'error', text: 'セットアップは既に完了しています' },
  session_expired: { kind: 'warn', text: 'セッションが失効しました。再度ログインしてください' },
  password_changed: { kind: 'success', text: 'パスワードを変更しました。再度ログインしてください' },
  project_created: { kind: 'success', text: 'プロジェクトを作成しました' },
  testcase_created: { kind: 'success', text: 'テストケースを作成しました' },
  testcase_updated: { kind: 'success', text: 'テストケースを更新しました' },
  testcase_ownership_transitioned: {
    kind: 'warn',
    text: '所有権が machine から human に変更されました。以後 Discovery の自動更新は停止します',
  },
  testcase_status_approved: { kind: 'success', text: 'テストケースを承認しました' },
  testcase_status_reverted: { kind: 'success', text: 'テストケースを下書きに戻しました' },
  testcase_status_archived: { kind: 'success', text: 'テストケースをアーカイブしました' },
  testcase_status_restored: { kind: 'success', text: 'テストケースを復帰しました' },
  testcase_status_invalid: { kind: 'error', text: 'この操作は許可されていません' },
  occ_conflict: { kind: 'error', text: '更新が競合しました。最新の内容を確認してください' },
  testcase_drift_accepted: { kind: 'success', text: 'drift を解消しました' },
  testcase_observation_adopted: { kind: 'success', text: '最新の観測を採用し、drift を解消しました' },
  testcase_updated_drift_accepted: { kind: 'success', text: 'テストケースを更新し、drift を解消しました' },
  testcase_observation_changed: {
    kind: 'warn',
    text: '確認した後に新しい観測が届いたため、何も変更していません。差分を確認し直してください',
  },
  testcase_no_drift: { kind: 'warn', text: 'このテストケースには drift が発生していません。' },
  token_issued: { kind: 'success', text: 'トークンを発行しました' },
  user_updated: { kind: 'success', text: 'ユーザー情報を更新しました' },
  user_last_admin_blocked: { kind: 'error', text: '最後の管理者の権限を変更することはできません' },
  profile_password_changed: { kind: 'success', text: 'パスワードを変更しました。他の端末では再ログインが必要です' },
} as const satisfies Record<string, Flash>;

export type FlashKey = keyof typeof FLASH_MESSAGES;

/** A fixed flash by key; unknown or missing keys show nothing. */
const isFlashKey = (key: string): key is FlashKey => Object.hasOwn(FLASH_MESSAGES, key);

export function fixedFlash(key: string | undefined): Flash | null {
  return key !== undefined && isFlashKey(key) ? FLASH_MESSAGES[key] : null;
}

/** Non-negative integer from a query value; anything else counts as 0 (SC-16: numbers only). */
export function countParam(value: string | undefined): number {
  const n = Number(value ?? '0');
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

/**
 * `bulk_result` toast (legacy texts). `excluded`: stale / drift drafts the UI's bulk approval left out
 * (I-41; the legacy system had none, so its texts are unchanged when it is 0).
 */
export function bulkResultFlash(
  action: BulkAction,
  updated: number,
  skipped: number,
  errors: number,
  excluded = 0,
): Flash {
  const label = BULK_ACTION_LABEL[action];
  if (errors > 0) {
    return { kind: 'warn', text: `${updated}件を${label}しました（${errors}件でエラー発生）` };
  }
  if (excluded > 0) {
    const rest = skipped > 0 ? `、${skipped}件はスキップ` : '';
    return { kind: 'success', text: `${updated}件を${label}しました（stale / drift の ${excluded}件は除外${rest}）` };
  }
  if (skipped > 0) {
    return { kind: 'success', text: `${updated}件を${label}しました（${skipped}件はスキップ）` };
  }
  return { kind: 'success', text: `${updated}件のテストケースを${label}しました` };
}

export const tokenRevokedFlash = (name: string): Flash => ({
  kind: 'success',
  text: `トークン「${name}」を失効しました`,
});
export const userCreatedFlash = (name: string): Flash => ({
  kind: 'success',
  text: `ユーザー「${name}」を追加しました`,
});
export const userRoleChangedFlash = (name: string, roleLabel: string): Flash => ({
  kind: 'success',
  text: `${name} のロールを ${roleLabel} に変更しました`,
});
export const userPasswordResetFlash = (name: string): Flash => ({
  kind: 'success',
  text: `${name} のパスワードをリセットしました`,
});

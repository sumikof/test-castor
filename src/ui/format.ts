// Display labels and formatting shared by the pages (pure: safe in server and client bundles).
import type { BulkAction, Category, HistoryAction, Role } from '../schemas/enums';

export const CATEGORY_LABEL: Record<Category, string> = {
  normal: '正常系',
  abnormal: '異常系',
  boundary: '境界値',
  error_handling: 'エラーハンドリング',
};

/** Short form used in the test case list cells. */
export const CATEGORY_SHORT: Record<Category, string> = {
  normal: '正常',
  abnormal: '異常',
  boundary: '境界',
  error_handling: 'エラー',
};

export const ROLE_LABEL: Record<Role, string> = { admin: '管理者', editor: '編集者', viewer: '閲覧者' };

export const BULK_ACTION_LABEL: Record<BulkAction, string> = {
  approve: '承認',
  archive: 'アーカイブ',
  restore: '復帰',
};

export const HISTORY_ACTION_LABEL: Record<HistoryAction, string> = {
  created: '作成',
  updated: '更新',
  status_changed: 'ステータス変更',
  imported: '取り込み',
};

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD HH:mm` in UTC (identical on server and client, so hydration never differs). */
export function formatDateTime(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Relative time against `now` (passed from the loader so server and client render the same text). */
export function formatRelativeTime(epochMs: number, now: number): string {
  const diff = Math.max(0, now - epochMs);
  if (diff < MINUTE) {
    return 'たった今';
  }
  if (diff < HOUR) {
    return `${Math.floor(diff / MINUTE)}分前`;
  }
  if (diff < DAY) {
    return `${Math.floor(diff / HOUR)}時間前`;
  }
  if (diff < 30 * DAY) {
    return `${Math.floor(diff / DAY)}日前`;
  }
  return formatDateTime(epochMs);
}

/** A JSON-ish value as one line of text: strings raw, everything else as JSON (`undefined` → ''). */
export function valueText(value: unknown): string {
  if (value === undefined) {
    return '';
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

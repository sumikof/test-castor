// Display labels and formatting shared by the pages (pure: safe in server and client bundles).
import type { BulkAction, Category, HistoryAction, Role } from '../schemas/enums';
import type { Capability } from '../domain/rbac';

export const CATEGORY_LABEL: Record<Category, string> = {
  normal: '正常系',
  abnormal: '異常系',
  boundary: '境界値',
  error_handling: 'エラーハンドリング',
};

export const ROLE_LABEL: Record<Role, string> = { admin: '管理者', editor: '編集者', viewer: '閲覧者' };

/** What each capability lets a role do (the 403 page's 「必要なロール」). */
export const CAPABILITY_LABEL: Record<Capability, string> = {
  'project.read': 'プロジェクトの閲覧',
  'project.write': 'プロジェクトの作成・設定',
  'testcase.read': 'テストケースの閲覧',
  'testcase.write': 'テストケースの作成・編集・承認',
  'sync.status': '同期状況の閲覧',
  'token.manage': 'API トークンの発行・失効',
  'user.manage': 'ユーザーの管理',
};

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

/** Time zone of every absolute time the UI prints (`formatDateTime`). Shown in column labels and titles. */
export const DISPLAY_TIME_ZONE = 'UTC';

/** `formatDateTime` with the zone spelled out, for `title` attributes: `YYYY-MM-DD HH:mm UTC`. */
export function formatDateTimeWithZone(epochMs: number): string {
  return `${formatDateTime(epochMs)} ${DISPLAY_TIME_ZONE}`;
}

/** Machine-readable value for `<time dateTime>` (ISO 8601 in UTC, minute precision). */
export function isoDateTime(epochMs: number): string {
  return `${new Date(epochMs).toISOString().slice(0, 16)}Z`;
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

/**
 * 「n分前から」 for a case no longer observed since its last sighting (「14日前から観測なし」). Under a
 * minute 「たった今から」 does not read naturally: the sighting was the previous sync, so 「直近の同期から」.
 */
export function formatSinceLastSeen(lastSeenAt: number, now: number): string {
  return now - lastSeenAt < MINUTE ? '直近の同期から' : `${formatRelativeTime(lastSeenAt, now)}から`;
}

/**
 * 信頼度 (0–1) as a whole percentage (「87%」): the list rows and the detail use this one form, never the
 * raw float (which showed artefacts like 0.8700000000000001).
 */
export function formatConfidence(confidence: number): string {
  return `${Math.round(Math.min(1, Math.max(0, confidence)) * 100)}%`;
}

/** A JSON-ish value as one line of text: strings raw, everything else as JSON (`undefined` → ''). */
export function valueText(value: unknown): string {
  if (value === undefined) {
    return '';
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

// S-08 list query (filters + cursor pagination) and its URLs. Pure: used by loaders and components.
//
// The detail pages carry the list query as one `from` parameter (the list's own query string), so a
// case opened from a filtered list knows its review queue (n / N, 前へ / 次へ) and every way back to the
// list restores the same filters and page. A detail URL without `from` is the unfiltered list's queue.
import { CATEGORIES, LIST_SORTS, OWNERSHIPS, STATUSES } from '../schemas/enums';
import type { Category, ListSort, Ownership, Status } from '../schemas/enums';
import { LIMITS } from '../schemas/limit-values';
import { CATEGORY_LABEL, formatSinceLastSeen } from './format';

/** Default page size of the UI list (the API default is larger). */
const LIST_PAGE_SIZE = 20;

export interface ListFilters {
  status?: Status;
  category?: Category;
  ownership?: Ownership;
  drift?: boolean;
  is_stale?: boolean;
  target?: string;
  /** Page-only text search: a substring of the title or the target, or the start of the ID. */
  q?: string;
  /**
   * Page-only: `false` leaves archived rows out (`archived=false`; the drift / stale attention links and
   * the status select's 「archived を除く」, whose form value is `status=active`). Dropped when a status is
   * chosen (the status says it already).
   */
  archived?: false;
  /**
   * Page-only: approved test cases the agents no longer observe (`unobserved=true`, I-30): every live
   * identity is stale, but the canonical `is_stale` stays false because the rollup protects approved
   * cases (docs/data-model.md). Disjoint from stale.
   */
  unobserved?: true;
}

/** The status select's value for 「archived を除く」 (normalised to `archived=false`). */
export const STATUS_ACTIVE = 'active';

export interface ListQuery {
  filters: ListFilters;
  cursor?: string;
  limit: number;
  /** Page-only sort (`?sort=`, I-45); absent: newest created first (the API's order). */
  sort?: ListSort;
}

/** The sort select's options, the default first (its value '' leaves `sort` out of the URL). */
export const SORT_OPTIONS: ReadonlyArray<{ value: ListSort | ''; label: string }> = [
  { value: '', label: '並び: 作成の新しい順' },
  { value: 'confidence', label: '並び: 信頼度の低い順' },
  { value: 'last_seen', label: '並び: 最終観測の新しい順' },
];

const pick = <T extends string>(value: string | undefined, allowed: ReadonlyArray<T>) =>
  allowed.find((v) => v === value);
const bool = (value: string | undefined) => (value === 'true' ? true : value === 'false' ? false : undefined);
const text = (value: string | undefined) => value?.trim().slice(0, LIMITS.target) || undefined;

/** Unknown values (including the filter form's `all`) are ignored, like the legacy UI. */
export function parseListQuery(get: (key: string) => string | undefined): ListQuery {
  const limit = Number(get('limit'));
  const cursor = get('cursor');
  const filters: ListFilters = {};
  const rawStatus = get('status');
  const status = pick(rawStatus, STATUSES);
  const category = pick(get('category'), CATEGORIES);
  const ownership = pick(get('ownership'), OWNERSHIPS);
  const drift = bool(get('drift'));
  const isStale = bool(get('is_stale'));
  const target = text(get('target'));
  const q = text(get('q'));
  const sort = pick(get('sort'), LIST_SORTS);
  if (status) {
    filters.status = status;
  } else if (get('archived') === 'false' || rawStatus === STATUS_ACTIVE) {
    filters.archived = false;
  }
  if (category) {
    filters.category = category;
  }
  if (ownership) {
    filters.ownership = ownership;
  }
  if (drift !== undefined) {
    filters.drift = drift;
  }
  if (isStale !== undefined) {
    filters.is_stale = isStale;
  }
  if (target) {
    filters.target = target;
  }
  if (q) {
    filters.q = q;
  }
  if (get('unobserved') === 'true') {
    filters.unobserved = true;
  }
  return {
    filters,
    ...(cursor && { cursor }),
    limit: Number.isInteger(limit) && limit >= 1 && limit <= LIMITS.pageMax ? limit : LIST_PAGE_SIZE,
    ...(sort && { sort }),
  };
}

export const hasActiveFilter = (f: ListFilters) => Object.keys(f).length > 0;

const FILTER_KEYS = [
  'status',
  'category',
  'ownership',
  'drift',
  'is_stale',
  'unobserved',
  'archived',
  'target',
  'q',
] as const;

type FilterKey = (typeof FILTER_KEYS)[number];

/**
 * The list view behind each attention count (要レビュー, its 自動取り込み part, drift, stale). The hub
 * cells and the list's summary link here, and src/server/projects.ts counts exactly these rows
 * (tests/db/projects-tokens.test.ts holds count = list total): every draft is awaiting review, and
 * drift / stale leave the archive out because archiving does not clear the flags; 観測なし selects approved
 * cases only (I-30).
 */
export const ATTENTION_FILTERS = {
  review: { status: 'draft' },
  reviewMachine: { status: 'draft', ownership: 'machine' },
  drift: { drift: true, archived: false },
  stale: { is_stale: true, archived: false },
  /** Approved cases only, so no archive rule (I-30). */
  unobserved: { unobserved: true },
} as const satisfies Record<string, ListFilters>;

/** Query string pairs of a list URL (filters first, then the sort, cursor and a non-default limit). */
export function listQueryPairs(q: {
  filters: ListFilters;
  cursor?: string | undefined;
  limit?: number;
  sort?: ListSort | undefined;
}): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const key of FILTER_KEYS) {
    const value = q.filters[key];
    if (value !== undefined) {
      pairs.push([key, String(value)]);
    }
  }
  if (q.sort) {
    pairs.push(['sort', q.sort]);
  }
  if (q.cursor) {
    pairs.push(['cursor', q.cursor]);
  }
  if (q.limit !== undefined && q.limit !== LIST_PAGE_SIZE) {
    pairs.push(['limit', String(q.limit)]);
  }
  return pairs;
}

export function listUrl(
  pid: string,
  q: { filters: ListFilters; cursor?: string | undefined; limit?: number; sort?: ListSort | undefined } = {
    filters: {},
  },
) {
  return withSearch(`/projects/${pid}/testcases`, new URLSearchParams(listQueryPairs(q)));
}

/** `path` plus the query (typed so the result is still a route URL). */
export function withSearch<P extends string>(path: P, params: URLSearchParams): P | `${P}?${string}` {
  const qs = params.toString();
  return qs === '' ? path : `${path}?${qs}`;
}

// ---------------------------------------------------------------------------------------------------
// The list context of the detail pages (`?from=`)

/**
 * The list query as the `from` value of a detail URL ('' for the unfiltered first page). A sort is left
 * out, and with it its cursor (I-45): the review queue walks the filtered rows in the default order, so
 * its 「n / N」 and 次へ stay those of the queue; the way back is the first page of that list.
 */
export const listContext = (q: {
  filters: ListFilters;
  cursor?: string | undefined;
  limit?: number;
  sort?: ListSort | undefined;
}): string =>
  new URLSearchParams(
    listQueryPairs({
      filters: q.filters,
      cursor: q.sort ? undefined : q.cursor,
      ...(q.limit !== undefined && { limit: q.limit }),
    }),
  ).toString();

/** The list query a `from` value names (normalised: unknown keys and values are dropped). */
export function parseListContext(from: string | undefined): ListQuery {
  const params = new URLSearchParams(from ?? '');
  return parseListQuery((key) => params.get(key) ?? undefined);
}

/**
 * Whether a list context is a review queue of drafts (`status=draft`, not narrowed to stale cases,
 * whose purpose is clean-up): its cases keep 承認して次へ as their primary action (I-28).
 */
export function isDraftReview(from: string): boolean {
  if (from === '') {
    return false;
  }
  const { filters } = parseListContext(from);
  return filters.status === 'draft' && filters.is_stale !== true;
}

/** The list URL a `from` value names. */
export const listUrlFromContext = (pid: string, from: string) =>
  withSearch(`/projects/${pid}/testcases`, new URLSearchParams(from));

/**
 * `url` with the list context appended as `from` (unchanged for the unfiltered list, so existing
 * detail URLs stay as they were).
 */
export function withContext<U extends string>(url: U, from: string): U | `${U}${'?' | '&'}from=${string}` {
  if (from === '') {
    return url;
  }
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}from=${encodeURIComponent(from)}` as const;
}

/** The review queue of a detail page (its list context, position and neighbours). */
export interface ReviewQueue {
  from: string;
  /** 1-based position; null when the case does not match the list's filters (any more). */
  index: number | null;
  total: number;
  /** Matching cases from this one on (itself when it matches): the 「残り N 件」 of the queue bar. */
  remaining: number;
  prevId: string | null;
  nextId: string | null;
}

/** `next` value of 「承認して次へ」 at the end of the queue: go back to the list. */
export const QUEUE_END = 'list';

/** The applied filters in a few words, for the queue bar (「すべて」 without filters). */
export function filterSummary(f: ListFilters): string {
  const parts: Array<string> = [];
  if (f.status) {
    parts.push(f.status);
  }
  if (f.archived === false) {
    parts.push('archived 以外');
  }
  if (f.category) {
    parts.push(CATEGORY_LABEL[f.category]);
  }
  if (f.ownership) {
    parts.push(f.ownership);
  }
  if (f.drift !== undefined) {
    parts.push(f.drift ? 'drift' : 'drift なし');
  }
  if (f.is_stale !== undefined) {
    parts.push(f.is_stale ? 'stale' : 'stale なし');
  }
  if (f.unobserved) {
    parts.push('観測なし');
  }
  if (f.target) {
    parts.push(`対象「${f.target}」`);
  }
  if (f.q) {
    parts.push(`「${f.q}」`);
  }
  return parts.length === 0 ? 'すべて' : parts.join(' · ');
}

// ---------------------------------------------------------------------------------------------------
// The filter bar's chips and toggles, and the rows' reasons (c3-list-b, I-31)

/** The applied filters `filters` minus `key` (a chip's 「×」 link). */
export function withoutFilter(filters: ListFilters, key: FilterKey): ListFilters {
  const rest: ListFilters = { ...filters };
  delete rest[key];
  return rest;
}

/** One removable chip per applied filter, in URL order. */
export function filterChips(f: ListFilters): Array<{ key: FilterKey; label: string }> {
  const label: Record<FilterKey, string | undefined> = {
    status: f.status && `ステータス: ${f.status}`,
    category: f.category && `カテゴリ: ${CATEGORY_LABEL[f.category]}`,
    ownership: f.ownership && `所有: ${f.ownership}`,
    drift: f.drift === undefined ? undefined : f.drift ? 'drift' : 'drift なし',
    is_stale: f.is_stale === undefined ? undefined : f.is_stale ? 'stale' : 'stale なし',
    unobserved: f.unobserved && '観測なし（承認済み）',
    archived: f.archived === false ? 'archived を除く' : undefined,
    target: f.target && `対象: ${f.target}`,
    q: f.q && `検索: ${f.q}`,
  };
  return FILTER_KEYS.flatMap((key) => {
    const text = label[key];
    return text === undefined ? [] : [{ key, label: text }];
  });
}

/**
 * The indices a Shift+click selects: from the last clicked row (`anchor`) to `target`, both included.
 * Without an anchor (or a stale one) only the clicked row.
 */
export function selectionRange(anchor: number | null, target: number, rows: number): Array<number> {
  if (anchor === null || anchor < 0 || anchor >= rows) {
    return [target];
  }
  const [from, to] = anchor <= target ? [anchor, target] : [target, anchor];
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

export interface RowSignals {
  drift: boolean;
  isStale: boolean;
  /** Approved, and every live identity is stale (`unobserved=true`). */
  unobserved: boolean;
  /** Labels of the fields the latest observation changed (drift rows; empty when unknown). */
  driftFields: ReadonlyArray<string>;
  /** The newest `last_seen_at` of the case's identities (null: never observed, e.g. manual). */
  lastSeenAt: number | null;
}

/** Why a row needs attention, in a few words (what changed / since when it is not observed). */
export function rowReasons(row: RowSignals, now: number): Array<{ kind: 'drift' | 'stale'; text: string }> {
  const reasons: Array<{ kind: 'drift' | 'stale'; text: string }> = [];
  if (row.drift) {
    reasons.push({
      kind: 'drift',
      text: row.driftFields.length > 0 ? `${row.driftFields.join('・')} に差分` : '最新の観測と差分あり',
    });
  }
  if (row.isStale || row.unobserved) {
    reasons.push({
      kind: 'stale',
      text: row.lastSeenAt === null ? '観測されていません' : `${formatSinceLastSeen(row.lastSeenAt, now)}観測なし`,
    });
  }
  return reasons;
}

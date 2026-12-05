// S-08 list query (filters + cursor pagination) and its URLs. Pure: used by loaders and components.
import { CATEGORIES, OWNERSHIPS, STATUSES } from '../schemas/enums';
import type { Category, Ownership, Status } from '../schemas/enums';
import { LIMITS } from '../schemas/limit-values';

/** Default page size of the UI list (the API default is larger). */
export const LIST_PAGE_SIZE = 20;

export interface ListFilters {
  status?: Status;
  category?: Category;
  ownership?: Ownership;
  drift?: boolean;
  is_stale?: boolean;
  target?: string;
}

export interface ListQuery {
  filters: ListFilters;
  cursor?: string;
  limit: number;
}

const pick = <T extends string>(value: string | undefined, allowed: ReadonlyArray<T>) =>
  allowed.find((v) => v === value);
const bool = (value: string | undefined) => (value === 'true' ? true : value === 'false' ? false : undefined);

/** Unknown values (including the filter form's `all`) are ignored, like the legacy UI. */
export function parseListQuery(get: (key: string) => string | undefined): ListQuery {
  const target = get('target')?.trim();
  const limit = Number(get('limit'));
  const cursor = get('cursor');
  const filters: ListFilters = {};
  const status = pick(get('status'), STATUSES);
  const category = pick(get('category'), CATEGORIES);
  const ownership = pick(get('ownership'), OWNERSHIPS);
  const drift = bool(get('drift'));
  const isStale = bool(get('is_stale'));
  if (status) {
    filters.status = status;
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
    filters.target = target.slice(0, LIMITS.target);
  }
  return {
    filters,
    ...(cursor && { cursor }),
    limit: Number.isInteger(limit) && limit >= 1 && limit <= LIMITS.pageMax ? limit : LIST_PAGE_SIZE,
  };
}

export const hasActiveFilter = (f: ListFilters) => Object.keys(f).length > 0;

/** Query string pairs of a list URL (filters first, then cursor and a non-default limit). */
export function listQueryPairs(q: {
  filters: ListFilters;
  cursor?: string | undefined;
  limit?: number;
}): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const key of ['status', 'category', 'ownership', 'drift', 'is_stale', 'target'] as const) {
    const value = q.filters[key];
    if (value !== undefined) {
      pairs.push([key, String(value)]);
    }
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
  q: { filters: ListFilters; cursor?: string | undefined; limit?: number } = { filters: {} },
) {
  return withSearch(`/projects/${pid}/testcases`, new URLSearchParams(listQueryPairs(q)));
}

/** `path` plus the query (typed so the result is still a route URL). */
export function withSearch<P extends string>(path: P, params: URLSearchParams): P | `${P}?${string}` {
  const qs = params.toString();
  return qs === '' ? path : `${path}?${qs}`;
}

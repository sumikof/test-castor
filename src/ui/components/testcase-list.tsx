// S-08 test case list (also the backdrop of the S-15 bulk confirmation at …/bulk-confirm).
// Reference: docs/design/juice/c3-list-b.html (C3, I-31): a one-line filter bar with removable chips,
// and rows that carry the observation (ID · target · why the row needs attention, last observed + 信頼度).
//
// Filters and bulk actions are plain GET forms, so everything works without JavaScript. With
// JavaScript, a filter select applies itself, the forms navigate client-side, the bulk bar counts the
// selection (read from the checkboxes themselves, so boxes ticked before hydration count), the header
// checkbox selects the page and Shift+click selects a range (I-35).
// The server renders the same markup as the hydrated page; what differs without JavaScript (the bulk
// actions shown inline instead of behind 一括操作, the 適用 button) is switched by CSS
// `@media (scripting: …)`, so nothing moves when the page hydrates.
import { Link, useRouter } from '@void/react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { BULK_ACTIONS, CATEGORIES, OWNERSHIPS, STATUSES } from '../../schemas/enums';
import type { Category, ListSort, Ownership, Status } from '../../schemas/enums';
import { BULK_ACTION_LABEL, CATEGORY_LABEL, formatConfidence, formatDateTime, formatRelativeTime } from '../format';
import {
  ATTENTION_FILTERS,
  SORT_OPTIONS,
  STATUS_ACTIVE,
  filterChips,
  filterSummary,
  hasActiveFilter,
  listContext,
  listQueryPairs,
  listUrl,
  rowReasons,
  selectionRange,
  withContext,
  withSearch,
  withoutFilter,
} from '../testcase-list';
import type { ListFilters } from '../testcase-list';
import { projectUrls, testCaseUrls } from '../urls';
import { AttentionLink, DriftMarker, OwnershipPill, StaleMarker, StatusPill } from './badges';
import { CopyButton } from './copy';
import { EmptyState } from './empty-state';
import type { FrameProject } from './frame';
import { PageFrame, useCapabilities } from './frame';
import { Caret, PlusIcon, SearchIcon } from './icons';
import { replayEarlyChange, useHydrated } from './hydrated';
import { RelativeTime } from './time';

interface TestCaseListItem {
  id: string;
  title: string;
  target: string | null;
  category: Category;
  status: Status;
  ownership: Ownership;
  /** The agent origin that mirrors the test case (null for manual ones). */
  origin: string | null;
  drift: boolean;
  isStale: boolean;
  updatedAt: number;
  /** Approved, and no agent observes it any more (I-30). */
  unobserved: boolean;
  /** Drift rows: labels of the fields the latest observation changed. */
  driftFields: Array<string>;
  /** Newest last-seen time of the case's identities (null: never observed). */
  lastSeenAt: number | null;
  confidence: number | null;
}

interface SyncSummary {
  origins: Array<{ origin: string; lastCommittedAt: number; created: number; changed: number; staled: number }>;
  /** Every draft: the rows behind the 要レビュー link (`ATTENTION_FILTERS.review`). */
  review: number;
  /** The machine-owned drafts among them (うち自動取り込み). */
  reviewMachine: number;
  /** Not archived (the drift / stale links carry `archived=false`). */
  drift: number;
  stale: number;
  /** Approved cases no longer observed (`ATTENTION_FILTERS.unobserved`, I-30). */
  unobserved: number;
}

export interface TestCaseListProps {
  project: FrameProject;
  filters: ListFilters;
  cursor: string | null;
  limit: number;
  /** Page-only sort (`?sort=`, I-45); null: newest created first. */
  sort: ListSort | null;
  items: Array<TestCaseListItem>;
  total: number;
  nextCursor: string | null;
  sync: SyncSummary;
  now: number;
}

type ListPath = `/projects/${string}/testcases` | `/projects/${string}/testcases/bulk-confirm`;

/** GET submit of a form to `path` as a client-side visit (the query the browser would have built). */
function useGetFormVisit(path: ListPath, clean: (params: URLSearchParams) => URLSearchParams = (p) => p) {
  const router = useRouter();
  return useCallback(
    (form: HTMLFormElement, extra: ReadonlyArray<[string, string]> = []) => {
      const pairs: Array<[string, string]> = [];
      for (const [k, v] of new FormData(form)) {
        if (typeof v === 'string') {
          pairs.push([k, v]);
        }
      }
      void router.visit(withSearch(path, clean(new URLSearchParams([...pairs, ...extra]))));
    },
    [router, path, clean],
  );
}

/**
 * Drops "すべて" and empty filter values, so the URL only carries active filters, and spells the status
 * select's 「archived を除く」 the way the attention links do (`archived=false`).
 */
function activeFiltersOnly(params: URLSearchParams): URLSearchParams {
  return new URLSearchParams(
    [...params].flatMap(([k, v]): Array<[string, string]> => {
      if (v === 'all' || v.trim() === '') {
        return [];
      }
      return [k === 'status' && v === STATUS_ACTIVE ? ['archived', 'false'] : [k, v]];
    }),
  );
}

/** True when the applied filters are exactly `quick` (the attention link is the current view). */
function isQuickFilter(filters: ListFilters, quick: ListFilters): boolean {
  const pairs = listQueryPairs({ filters });
  const want = listQueryPairs({ filters: quick });
  return pairs.length === want.length && want.every(([k, v]) => pairs.some(([pk, pv]) => pk === k && pv === v));
}

/**
 * Attention counts (要レビュー / drift / stale, and 観測なし when there is any) as filter links, then the
 * last sync of each origin on the right. Each count is the number of rows its link shows
 * (`ATTENTION_FILTERS`): 要レビュー is every draft, with the machine-owned part (うち自動取り込み) as its own
 * link right after it; drift / stale leave the archive out. What the last sync itself created is in the
 * origin's tooltip.
 */
function SyncSummaryPanel(props: { pid: string; sync: SyncSummary; filters: ListFilters; now: number }) {
  const { pid, sync, filters } = props;
  const links = [
    { kind: 'review', label: '要レビュー', count: sync.review },
    { kind: 'drift', label: 'drift', count: sync.drift },
    { kind: 'stale', label: 'stale', count: sync.stale },
  ] as const;
  const machine = ATTENTION_FILTERS.reviewMachine;
  return (
    <section className="sync-summary" data-testid="sync-summary" aria-label="要確認の件数とエージェント同期">
      <div className="sync-metrics">
        {links.map((l) => (
          <span key={l.kind} className="sync-metric">
            <AttentionLink
              kind={l.kind}
              label={l.label}
              count={l.count}
              href={listUrl(pid, { filters: ATTENTION_FILTERS[l.kind] })}
              current={isQuickFilter(filters, ATTENTION_FILTERS[l.kind])}
              testId={`sync-${l.kind}-count`}
            />
            {l.kind === 'review' && (
              // The regression contract: `sync-new-count` leads to status=draft&ownership=machine.
              <Link
                href={listUrl(pid, { filters: machine })}
                className="sync-breakdown"
                data-testid="sync-new-count"
                aria-current={isQuickFilter(filters, machine) ? 'true' : undefined}
              >
                うち自動取り込み <span className="sync-breakdown-count">{sync.reviewMachine}</span>
              </Link>
            )}
          </span>
        ))}
        {sync.unobserved > 0 && (
          <AttentionLink
            kind="stale"
            label="観測なし（承認済み）"
            count={sync.unobserved}
            href={listUrl(pid, { filters: ATTENTION_FILTERS.unobserved })}
            current={isQuickFilter(filters, ATTENTION_FILTERS.unobserved)}
            title="承認済みで、どのエージェントの観測にも現れなくなったテストケース"
            testId="sync-unobserved-count"
          />
        )}
      </div>
      {sync.origins.length > 0 && (
        <div className="sync-origins" role="group" aria-label="エージェントの最終同期">
          {sync.origins.map((o) => (
            <span
              key={o.origin}
              className="sync-origin-item"
              data-testid={`sync-last-time-${o.origin}`}
              title={`最終同期 ${formatDateTime(o.lastCommittedAt)} UTC（新規 ${o.created} / 変更 ${o.changed} / stale ${o.staled}）`}
            >
              {o.origin}: {formatRelativeTime(o.lastCommittedAt, props.now)}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function FilterSelect(props: {
  id: string;
  name: string;
  label: string;
  /** The `all` option's text (it doubles as the label while the select is closed). */
  allLabel: string;
  current: string | undefined;
  options: ReadonlyArray<{ value: string; label: string }>;
  onApply: (form: HTMLFormElement) => void;
}) {
  return (
    <div className="filter-field">
      <label htmlFor={props.id} className="filter-label">
        {props.label}
      </label>
      <select
        id={props.id}
        name={props.name}
        className="select select-compact"
        data-testid={props.id}
        defaultValue={props.current ?? 'all'}
        ref={replayEarlyChange}
        onChange={(e) => {
          const form = e.currentTarget.form;
          if (form) {
            props.onApply(form);
          }
        }}
      >
        <option value="all">{props.allLabel}</option>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * A main toggle (drift / stale / 自動取り込み): a link to the same list with the filter added or removed,
 * so it works without JavaScript and keeps the other applied filters.
 */
function FilterToggle(props: {
  href: ReturnType<typeof listUrl>;
  on: boolean;
  testId: string;
  dot?: 'drift' | 'stale';
  children: ReactNode;
}) {
  return (
    <Link
      href={props.href}
      className={props.on ? 'toggle-pill is-on' : 'toggle-pill'}
      data-testid={props.testId}
      data-state={props.on ? 'on' : 'off'}
    >
      {props.dot && <span className={`dot dot-${props.dot}`} aria-hidden="true" />}
      <span>{props.children}</span>
      <span className="visually-hidden">{props.on ? '（適用中。押すと外す）' : 'で絞り込む'}</span>
    </Link>
  );
}

/** The filters the 「詳細」 disclosure holds (folded on tablets and phones). */
const DETAIL_KEYS = ['category', 'ownership', 'target'] as const;

const isNode = (target: EventTarget): target is Node => 'nodeType' in target;

/**
 * With JavaScript, the folded 「詳細」 popover closes like a menu (I-37): Escape (focus back on its
 * summary), a click outside it, or focus moving out of it. Without JavaScript the native `<details>` only
 * toggles from its summary. On wide screens the fields are inline and the open state shows nothing.
 */
function useDismissableDetails() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const details = ref.current;
    if (!details) {
      return undefined;
    }
    const close = (focusSummary: boolean) => {
      if (!details.open) {
        return;
      }
      details.open = false;
      if (focusSummary) {
        details.querySelector('summary')?.focus();
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && details.open) {
        e.preventDefault();
        close(true);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!e.composedPath().includes(details)) {
        close(false);
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      // null: focus left the document (another window, a native select's list): keep it open.
      const next = e.relatedTarget;
      if (next !== null && isNode(next) && !details.contains(next)) {
        close(false);
      }
    };
    details.addEventListener('keydown', onKeyDown);
    details.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      details.removeEventListener('keydown', onKeyDown);
      details.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);
  return ref;
}

/**
 * The filter bar (c3-list-b): search (title, target, ID) · status (default すべて, or 「archived を除く」)
 * · the drift / stale / 自動取り込み toggles · 「詳細」 (category, ownership, target), then the applied
 * filters as removable chips. On wide screens 「詳細」 shows its fields inline (the regression contract
 * drives `filter-category` / `filter-ownership` / `filter-target` directly); from 1100px down it folds
 * into a popover. 適用 is only shown without JavaScript (the selects apply themselves, the text boxes on
 * Enter).
 */
function FilterBar({
  pid,
  filters,
  limit,
  sort,
}: {
  pid: string;
  filters: ListFilters;
  limit: number;
  sort: ListSort | undefined;
}) {
  const list = listUrl(pid);
  const router = useRouter();
  const visit = useGetFormVisit(projectUrls(pid).testcases, activeFiltersOnly);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    visit(e.currentTarget);
  };
  // Client-side visit like a Link (the plain href is the no-JS path).
  const onClear = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    void router.visit(list);
  };
  const toggled = (on: boolean, add: ListFilters, key: 'drift' | 'is_stale' | 'ownership') =>
    listUrl(pid, { filters: on ? withoutFilter(filters, key) : { ...filters, ...add }, limit, sort });
  const statusValue = filters.status ?? (filters.archived === false ? STATUS_ACTIVE : 'all');
  const detailCount = DETAIL_KEYS.filter((k) => filters[k] !== undefined).length;
  const chips = filterChips(filters);
  const detailsRef = useDismissableDetails();
  return (
    <section className="filter-bar" aria-label="絞り込み">
      {/* Keyed by the applied filters: after a visit (e.g. a chip's ×) the controls show the new state. */}
      <form
        key={JSON.stringify([filters, sort])}
        method="get"
        action={list}
        className="filter-form"
        data-testid="filter-form"
        role="search"
        aria-label="テストケースの絞り込み"
        onSubmit={onSubmit}
      >
        <div className="search-box">
          <SearchIcon />
          <label htmlFor="filter-q" className="visually-hidden">
            タイトル・ID・対象で検索
          </label>
          <input
            id="filter-q"
            name="q"
            type="search"
            className="input search-input"
            defaultValue={filters.q ?? ''}
            placeholder="タイトル・ID・対象で検索"
            data-testid="filter-q"
          />
        </div>
        <div className="filter-field">
          <label htmlFor="filter-status" className="visually-hidden">
            ステータス
          </label>
          <select
            id="filter-status"
            name="status"
            className="select select-compact"
            data-testid="filter-status"
            defaultValue={statusValue}
            ref={replayEarlyChange}
            onChange={(e) => {
              const form = e.currentTarget.form;
              if (form) {
                visit(form);
              }
            }}
          >
            <option value="all">ステータス: すべて</option>
            <option value={STATUS_ACTIVE}>ステータス: archived を除く</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        {/* I-45: the order from data the list already shows (最終観測 · 信頼度); the filters ride along. */}
        <div className="filter-field">
          <label htmlFor="filter-sort" className="visually-hidden">
            並び順
          </label>
          <select
            id="filter-sort"
            name="sort"
            className="select select-compact"
            data-testid="filter-sort"
            defaultValue={sort ?? ''}
            ref={replayEarlyChange}
            onChange={(e) => {
              const form = e.currentTarget.form;
              if (form) {
                visit(form);
              }
            }}
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="filter-toggles" role="group" aria-label="よく使う絞り込み">
          <FilterToggle
            href={toggled(filters.drift === true, { drift: true }, 'drift')}
            on={filters.drift === true}
            testId="filter-drift"
            dot="drift"
          >
            drift
          </FilterToggle>
          <FilterToggle
            href={toggled(filters.is_stale === true, { is_stale: true }, 'is_stale')}
            on={filters.is_stale === true}
            testId="filter-stale"
            dot="stale"
          >
            stale
          </FilterToggle>
          <FilterToggle
            href={toggled(filters.ownership === 'machine', { ownership: 'machine' }, 'ownership')}
            on={filters.ownership === 'machine'}
            testId="filter-machine"
          >
            自動取り込み
          </FilterToggle>
        </div>
        <details className="filter-more" ref={detailsRef}>
          <summary className="filter-more-summary">
            <span>詳細</span>
            {detailCount > 0 && (
              <span className="filter-more-count">
                {detailCount}
                <span className="visually-hidden"> 件の条件</span>
              </span>
            )}
            <Caret />
          </summary>
          <div className="filter-more-body">
            <FilterSelect
              id="filter-category"
              name="category"
              label="カテゴリ"
              allLabel="カテゴリ: すべて"
              current={filters.category}
              options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
              onApply={visit}
            />
            <FilterSelect
              id="filter-ownership"
              name="ownership"
              label="所有"
              allLabel="所有: すべて"
              current={filters.ownership}
              options={OWNERSHIPS.map((o) => ({ value: o, label: o }))}
              onApply={visit}
            />
            <div className="filter-field filter-field-target">
              <label htmlFor="filter-target" className="filter-label">
                対象
              </label>
              <input
                id="filter-target"
                name="target"
                type="search"
                className="input filter-input"
                defaultValue={filters.target ?? ''}
                placeholder="対象（クラス・メソッド）"
                data-testid="filter-target"
              />
            </div>
          </div>
        </details>
        {/* Toggles and page-only filters ride along when a select or a text box submits the form. */}
        {filters.drift !== undefined && <input type="hidden" name="drift" value={String(filters.drift)} />}
        {filters.is_stale !== undefined && <input type="hidden" name="is_stale" value={String(filters.is_stale)} />}
        {filters.unobserved && <input type="hidden" name="unobserved" value="true" />}
        <button type="submit" className="btn btn-secondary filter-apply" data-testid="btn-apply-filters">
          適用
        </button>
      </form>
      {chips.length > 0 && (
        <div className="active-chips" data-testid="filter-chips">
          <span className="visually-hidden">適用中の絞り込み:</span>
          {chips.map((chip) => (
            <Link
              key={chip.key}
              href={listUrl(pid, { filters: withoutFilter(filters, chip.key), limit, sort })}
              className="filter-chip"
              data-testid={`filter-chip-${chip.key}`}
            >
              <span>{chip.label}</span>
              <span className="filter-chip-x" aria-hidden="true">
                ×
              </span>
              <span className="visually-hidden">（この条件を外す）</span>
            </Link>
          ))}
          {/* A plain anchor: Void's Link would mark itself aria-current on the unfiltered list. */}
          <a href={list} className="btn-text filter-clear" data-testid="btn-clear-filters" onClick={onClear}>
            すべて解除
          </a>
        </div>
      )}
    </section>
  );
}

const BULK_FORM_ID = 'bulk-form';
const TABLE_ROWS_ID = 'testcase-rows';

/**
 * Selection count and the bulk actions. With JavaScript the three action buttons sit behind the 一括操作
 * toggle (disabled until something is selected) and appear next to it; without it the toggle is hidden
 * and the buttons are always shown. Both states come from the same server markup: CSS
 * `@media (scripting: …)` picks one, so the bar does not change when the page hydrates. With at least one
 * row ticked the bar sticks to the top of the viewport (bottom on phones), also by CSS (`:has`).
 */
function BulkBar(props: {
  pid: string;
  hiddenQuery: Array<[string, string]>;
  selected: number;
  onSelectAll: (checked: boolean) => void;
}) {
  const hydrated = useHydrated();
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const visit = useGetFormVisit(projectUrls(props.pid).bulkConfirm);
  const open = menuOpen && props.selected > 0;
  const actionsHidden = hydrated && !open;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && open) {
      setMenuOpen(false);
      toggleRef.current?.focus();
    }
  };
  return (
    <form
      id={BULK_FORM_ID}
      method="get"
      action={projectUrls(props.pid).bulkConfirm}
      className="bulk-bar"
      data-testid="bulk-bar"
      aria-label="一括操作"
    >
      {props.hiddenQuery.map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="bulk-left">
        <span className="bulk-count" data-testid="selected-count" aria-live="polite">
          {props.selected} 件選択中
        </span>
        <div className="bulk-buttons" onKeyDown={onKeyDown}>
          <button
            ref={toggleRef}
            type="button"
            className="btn btn-secondary bulk-toggle"
            data-testid="btn-bulk-action"
            disabled={props.selected === 0}
            aria-expanded={open}
            aria-controls="bulk-action-list"
            onClick={() => setMenuOpen((v) => !v)}
          >
            一括操作
            <Caret open={open} />
          </button>
          <div
            className={open ? 'bulk-action-list is-open' : 'bulk-action-list'}
            id="bulk-action-list"
            hidden={actionsHidden}
          >
            {BULK_ACTIONS.map((action) => (
              <button
                key={action}
                type="submit"
                name="action"
                value={action}
                className="btn btn-secondary"
                data-testid={`bulk-action-${action}`}
                onClick={(e) => {
                  const form = e.currentTarget.form;
                  if (form) {
                    e.preventDefault();
                    visit(form, [['action', action]]);
                  }
                }}
              >
                {BULK_ACTION_LABEL[action]}
              </button>
            ))}
          </div>
        </div>
        {/* Only where a mouse is (CSS: fine pointer with hover); touch has no Shift + click. */}
        {hydrated && props.selected === 0 && <span className="bulk-hint">Shift + クリックで範囲を選択</span>}
      </div>
      {hydrated && props.selected > 0 && (
        <button type="button" className="btn-text muted" onClick={() => props.onSelectAll(false)}>
          選択解除
        </button>
      )}
    </form>
  );
}

/** 「すべて選択」 of the page in the header's check cell (JavaScript only: disabled until hydrated). */
function SelectAllBox(props: { selected: number; rows: number; onSelectAll: (checked: boolean) => void }) {
  const hydrated = useHydrated();
  const ref = useRef<HTMLInputElement>(null);
  const some = props.selected > 0 && props.selected < props.rows;
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = some;
    }
  }, [some]);
  return (
    <label className="check-hit check-all">
      <input
        ref={ref}
        type="checkbox"
        data-testid="checkbox-select-all"
        checked={props.rows > 0 && props.selected === props.rows}
        onChange={(e) => props.onSelectAll(e.currentTarget.checked)}
        disabled={!hydrated}
        aria-label="表示中のテストケースをすべて選択"
      />
      <span className="check-all-text" aria-hidden="true">
        すべて選択
      </span>
    </label>
  );
}

/** 最終観測: relative time with 信頼度 under it; 「—」 for a case no agent has observed. */
function Observed({ row, now }: { row: TestCaseListItem; now: number }) {
  if (row.lastSeenAt === null) {
    return (
      <span className="observed-none">
        <span aria-hidden="true">—</span>
        <span className="visually-hidden">観測の記録なし</span>
      </span>
    );
  }
  return (
    <span className="observed-stack">
      <RelativeTime
        className="observed-time"
        at={row.lastSeenAt}
        now={now}
        titleLabel="最終観測"
        titleSuffix={row.origin ? `（${row.origin}）` : ''}
      />
      {row.confidence !== null && <span className="confidence-note">信頼度 {formatConfidence(row.confidence)}</span>}
    </span>
  );
}

function TestCaseTable(props: {
  pid: string;
  items: ReadonlyArray<TestCaseListItem>;
  selectable: boolean;
  selectedIds?: ReadonlyArray<string> | undefined;
  selection: { selected: number; rows: number; onSelectAll: (checked: boolean) => void };
  now: number;
  /** The list query, carried to the detail pages (their review queue and way back). */
  from: string;
  /** What the table shows, for its caption. */
  caption: string;
  sort: ListSort | null;
}) {
  const selected = new Set(props.selectedIds);
  return (
    <div className="table-scroll tc-table-wrap">
      <table
        data-testid="testcase-table"
        className={props.selectable ? 'data-table tc-table is-selectable' : 'data-table tc-table'}
      >
        <colgroup>
          {props.selectable && <col className="col-select" />}
          <col className="col-title" />
          <col className="col-status" />
          <col className="col-category" />
          <col className="col-source" />
          <col className="col-observed" />
          <col className="col-updated" />
          <col className="col-flag" />
        </colgroup>
        <caption className="visually-hidden">テストケース一覧（{props.caption}）</caption>
        <thead>
          <tr>
            {props.selectable && (
              <th scope="col" className="check-cell th-check">
                <SelectAllBox {...props.selection} />
              </th>
            )}
            <th scope="col" className="th-title" data-testid="th-title">
              タイトル
              {/* The target has no column of its own: it is the mono line under each title (I-31). */}
              <span className="th-sub" data-testid="th-target">
                ID · 対象
              </span>
            </th>
            <th scope="col" className="th-status" data-testid="th-status">
              ステータス
            </th>
            <th scope="col" className="th-category" data-testid="th-category">
              カテゴリ
            </th>
            <th scope="col" className="th-source">
              所有
            </th>
            <th
              scope="col"
              className="th-observed"
              aria-sort={
                props.sort === 'last_seen' ? 'descending' : props.sort === 'confidence' ? 'ascending' : undefined
              }
            >
              最終観測
            </th>
            <th scope="col" className="th-updated" data-testid="th-updated">
              更新
            </th>
            <th scope="col" className="th-flag col-end">
              印
            </th>
          </tr>
        </thead>
        {/* The target of 「一覧へスキップ」: the next Tab lands on the first row. */}
        <tbody id={TABLE_ROWS_ID}>
          {props.items.map((row) => {
            const reasons = rowReasons(row, props.now);
            return (
              <tr
                key={row.id}
                data-testid={`testcase-row-${row.id}`}
                className={row.status === 'archived' ? 'is-archived' : undefined}
              >
                {props.selectable && (
                  <td className="check-cell">
                    <label className="check-hit">
                      <input
                        type="checkbox"
                        name="ids[]"
                        value={row.id}
                        form={BULK_FORM_ID}
                        data-bulk-row=""
                        defaultChecked={selected.has(row.id)}
                        aria-label={`${row.title} を選択`}
                        data-testid={`checkbox-row-${row.id}`}
                      />
                    </label>
                  </td>
                )}
                <td className="td-title">
                  <Link
                    href={withContext(testCaseUrls(props.pid, row.id).detail, props.from)}
                    className="case-title"
                    data-testid={`cell-title-${row.id}`}
                    title={row.title}
                  >
                    {row.title}
                  </Link>
                  <div className="case-meta">
                    <span className="case-id" title={row.id}>
                      {row.id.slice(0, 8)}
                    </span>
                    {row.target && (
                      <span className="case-target" data-testid={`cell-target-${row.id}`} title={row.target}>
                        {row.target}
                      </span>
                    )}
                    {/* The card (≤ 760px) shows the last observation here, right of the ID line, so the
                        line of pills below never wraps (I-42); the table shows it in its own column. */}
                    {row.lastSeenAt !== null && (
                      <span className="case-observed-card">
                        <Observed row={row} now={props.now} />
                      </span>
                    )}
                    {/* Shortened in a table cell and clamped to two lines on a card: the full text is the tooltip. */}
                    {reasons.map((r) => (
                      <span key={r.kind} className={`case-reason is-${r.kind}`} title={r.text}>
                        {r.text}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="td-status" data-label="ステータス">
                  <StatusPill status={row.status} testId={`cell-status-${row.id}`} />
                </td>
                <td className="td-category" data-label="カテゴリ">
                  <span
                    className="case-category"
                    data-testid={`cell-category-${row.id}`}
                    title={CATEGORY_LABEL[row.category]}
                  >
                    {CATEGORY_LABEL[row.category]}
                  </span>
                </td>
                <td className="td-source" data-label="所有">
                  <OwnershipPill
                    ownership={row.ownership}
                    origin={row.origin}
                    testId={`cell-ownership-${row.id}`}
                    glyph
                  />
                </td>
                <td className="td-observed" data-label="最終観測">
                  <Observed row={row} now={props.now} />
                </td>
                <td className="td-updated" data-label="更新">
                  <RelativeTime
                    className="case-updated"
                    at={row.updatedAt}
                    now={props.now}
                    testId={`cell-updated-${row.id}`}
                  />
                </td>
                <td className="td-flag col-end" data-label="印">
                  <span className="flag-stack">
                    {row.drift && <DriftMarker testId={`badge-drift-${row.id}`} />}
                    {row.isStale && <StaleMarker testId={`badge-stale-${row.id}`} />}
                    {row.unobserved && <StaleMarker testId={`badge-unobserved-${row.id}`} label="観測なし" />}
                    {!row.drift && !row.isStale && !row.unobserved && (
                      <span className="flag-none">
                        <span aria-hidden="true">—</span>
                        <span className="visually-hidden">なし</span>
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Selection count of the row checkboxes inside `ref`, kept in sync with the DOM, plus Shift+click range
 * selection (I-35): a click with Shift sets every row from the last clicked one to this one to the
 * clicked box's new state.
 */
function useRowSelection() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const listeners = useRef(new Set<() => void>());
  const anchor = useRef<number | null>(null);
  const boxes = useCallback(
    () => Array.from(container?.querySelectorAll<HTMLInputElement>('input[data-bulk-row]') ?? []),
    [container],
  );
  const subscribe = useCallback((listener: () => void) => {
    const set = listeners.current;
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }, []);
  // A primitive snapshot ("selected/rows"), read from the checkboxes themselves.
  const snapshot = useSyncExternalStore(
    subscribe,
    () => {
      const all = boxes();
      return `${all.filter((b) => b.checked).length}/${all.length}`;
    },
    () => '0/0',
  );
  const [selected = 0, rows = 0] = snapshot.split('/').map(Number);
  const refresh = useCallback(() => {
    for (const listener of listeners.current) {
      listener();
    }
  }, []);
  const selectAll = (checked: boolean) => {
    for (const box of boxes()) {
      box.checked = checked;
    }
    anchor.current = null;
    refresh();
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    // Clicks on the label and the cell bubble here too; only a row checkbox itself counts.
    const all = boxes();
    const target = all.find((box) => box === e.target);
    if (!target) {
      return;
    }
    const index = all.indexOf(target);
    if (e.shiftKey) {
      for (const i of selectionRange(anchor.current, index, all.length)) {
        const box = all[i];
        if (box) {
          box.checked = target.checked;
        }
      }
      refresh();
    }
    anchor.current = index;
  };
  return { ref: setContainer, selected, rows, refresh, selectAll, onClick };
}

/** No rows for the applied filters: what was searched, and the ways out (clear all, or drop the search term). */
function FilteredEmptyState({ pid, filters }: { pid: string; filters: ListFilters }) {
  const { q, ...rest } = filters;
  return (
    <EmptyState
      testId="empty-state-filtered"
      title={q ? `「${q}」に一致するテストケースはありません` : '条件に一致するテストケースがありません'}
      descriptionTestId="empty-state-filtered-summary"
      description={
        q && !hasActiveFilter(rest)
          ? 'タイトル・対象・ID にこの語を含むテストケースはありません。語を変えるか、検索をやめてください。'
          : `絞り込み: ${filterSummary(filters)}。条件を変えるか、絞り込みを解除してください。`
      }
      actions={
        <>
          <Link href={listUrl(pid)} className="btn btn-secondary" data-testid="empty-state-clear-filters">
            絞り込みをすべて解除
          </Link>
          {q && hasActiveFilter(rest) && (
            <Link
              href={listUrl(pid, { filters: rest })}
              className="btn btn-secondary"
              data-testid="empty-state-clear-q"
            >
              検索語だけ外す
            </Link>
          )}
        </>
      }
    />
  );
}

/** The REST call an agent starts a sync with (there is no CLI: docs/sync-protocol.md). */
const syncStartExample = (pid: string) =>
  `POST /api/v1/projects/${pid}/sync/start\nAuthorization: Bearer <API トークン>\n{"origin": "<エージェント名>"}`;

/**
 * A project without test cases (and no filters): 「はじめかた」 — issue a token, sync with an agent,
 * review the drafts (docs/design/juice/c2-brand-a.html, I-25) — and creating one by hand as the fallback.
 */
function ProjectOnboarding({ pid }: { pid: string }) {
  const can = useCapabilities();
  const canWrite = can.allows('testcase.write');
  const canIssue = can.allows('token.manage');
  const example = syncStartExample(pid);
  return (
    <EmptyState
      align="start"
      testId="empty-state"
      title="テストケースがまだありません"
      description="AI エージェントでリポジトリを観測し、テストケースの下書きを同期しましょう。承認した後の変更は drift、観測から消えたものは stale として検知されます。"
    >
      <section className="onboarding-box" aria-labelledby="onboarding-box-title" data-testid="onboarding-steps">
        <h3 className="onboarding-box-head" id="onboarding-box-title">
          はじめかた（3 ステップ）
        </h3>
        <ol className="onboarding-list">
          <li className="onboarding-item">
            <span className="onboarding-num" aria-hidden="true">
              1
            </span>
            <div className="onboarding-body">
              <h4 className="onboarding-title">API トークンを発行</h4>
              <p className="onboarding-desc">
                {canIssue
                  ? 'エージェントが TMS へテストケースを同期するための認証トークンを発行します。'
                  : 'エージェントが TMS へ同期するための認証トークンは、管理者が「API トークン」から発行します。'}
              </p>
              {canIssue && (
                <div className="onboarding-actions">
                  <Link
                    href={projectUrls(pid).newToken}
                    className="btn btn-secondary"
                    data-testid="onboarding-issue-token"
                  >
                    API トークンを発行
                  </Link>
                </div>
              )}
            </div>
          </li>
          <li className="onboarding-item">
            <span className="onboarding-num" aria-hidden="true">
              2
            </span>
            <div className="onboarding-body">
              <h4 className="onboarding-title">エージェントで同期</h4>
              <p className="onboarding-desc">
                エージェントがトークンで同期セッションを開始し、観測を送って確定します（start → chunk →
                commit）。最初の要求は次のとおりです。
              </p>
              <div className="cmd-block">
                <pre className="cmd-text" data-testid="onboarding-sync-example">
                  <code>{example}</code>
                </pre>
                <CopyButton text={example} testId="onboarding-sync-copy" small />
              </div>
            </div>
          </li>
          <li className="onboarding-item">
            <span className="onboarding-num" aria-hidden="true">
              3
            </span>
            <div className="onboarding-body">
              <h4 className="onboarding-title">下書きをレビュー</h4>
              <p className="onboarding-desc">
                同期が終わると、観測したテストケースが draft としてここに並びます。内容を確かめて承認してください。
              </p>
            </div>
          </li>
        </ol>
      </section>
      {canWrite && (
        <div className="manual-fallback">
          <span>エージェントを使わずにテストケースを登録することもできます。</span>
          <Link href={projectUrls(pid).newTestCase} className="btn btn-secondary" data-testid="empty-state-create">
            手動でテストケースを作成
          </Link>
        </div>
      )}
    </EmptyState>
  );
}

/** The table's caption: the filters, and the order when it is not the default (I-45). */
function tableCaption(filters: ListFilters, sort: ListSort | null): string {
  const order = sort ? SORT_OPTIONS.find((o) => o.value === sort)?.label : undefined;
  return `絞り込み: ${filterSummary(filters)}${order ? `、${order}` : ''}`;
}

export function TestCaseListPage(
  props: TestCaseListProps & {
    /** Rows rendered ticked (the S-15 backdrop keeps the selection the dialog acts on). */
    selectedIds?: ReadonlyArray<string>;
    children?: ReactNode;
  },
) {
  const { project, filters, items } = props;
  const canWrite = useCapabilities().allows('testcase.write');
  const pid = project.id;
  const selection = useRowSelection();
  const isEmpty = items.length === 0;
  const pageQuery = { filters, limit: props.limit, sort: props.sort ?? undefined };
  const actions = canWrite ? (
    <Link href={projectUrls(pid).newTestCase} className="btn btn-primary" data-testid="btn-create-testcase">
      <PlusIcon />
      新規テストケース
    </Link>
  ) : undefined;
  return (
    <>
      {/* First in main: past the project head, summary, filters and bulk bar to the rows (c3-tech: 22 Tabs
          to the first row, I-37). Hidden until focused, like the layout's 本文へスキップ. */}
      {!isEmpty && (
        <a className="skip-link" href={`#${TABLE_ROWS_ID}`} data-testid="skip-to-rows">
          一覧へスキップ
        </a>
      )}
      <PageFrame project={project} projectNameTestId="project-name" projectActions={actions} focusHeadingOnFlash>
        <div id="testcase-list-section" className="tc-list" data-testid="testcase-list-section">
          {(props.sync.origins.length > 0 || props.sync.review > 0) && (
            <SyncSummaryPanel pid={pid} sync={props.sync} filters={filters} now={props.now} />
          )}
          {/* A project without test cases shows only its 「はじめかた」: nothing to filter yet. */}
          {(props.total > 0 || hasActiveFilter(filters)) && (
            <FilterBar pid={pid} filters={filters} limit={props.limit} sort={props.sort ?? undefined} />
          )}
          <div ref={selection.ref} className="tc-list-body" onChange={selection.refresh} onClick={selection.onClick}>
            {canWrite && !isEmpty && (
              <BulkBar
                pid={pid}
                hiddenQuery={listQueryPairs({ ...pageQuery, cursor: props.cursor ?? undefined })}
                selected={selection.selected}
                onSelectAll={selection.selectAll}
              />
            )}
            {isEmpty ? (
              hasActiveFilter(filters) ? (
                <FilteredEmptyState pid={pid} filters={filters} />
              ) : (
                <ProjectOnboarding pid={pid} />
              )
            ) : (
              <TestCaseTable
                pid={pid}
                items={items}
                selectable={canWrite}
                selectedIds={props.selectedIds}
                selection={{ selected: selection.selected, rows: selection.rows, onSelectAll: selection.selectAll }}
                now={props.now}
                from={listContext({ ...pageQuery, cursor: props.cursor ?? undefined })}
                caption={tableCaption(filters, props.sort)}
                sort={props.sort}
              />
            )}
          </div>
          <footer className="table-foot">
            <p className="table-foot-count">
              全 <span data-testid="testcase-count">{props.total}</span> 件{!isEmpty && `中 ${items.length} 件を表示`}
            </p>
            {!isEmpty && (
              <nav className="pagination" data-testid="pagination" aria-label="ページ送り">
                {props.cursor && (
                  <Link href={listUrl(pid, pageQuery)} className="btn-text" data-testid="link-back-to-top">
                    先頭に戻る
                  </Link>
                )}
                {props.nextCursor ? (
                  <Link
                    href={listUrl(pid, { ...pageQuery, cursor: props.nextCursor })}
                    className="btn-text"
                    data-testid="btn-next-page"
                  >
                    次へ
                  </Link>
                ) : (
                  <span className="btn-text" aria-disabled="true" data-testid="btn-next-page">
                    次へ
                  </span>
                )}
              </nav>
            )}
          </footer>
        </div>
        {props.children}
      </PageFrame>
    </>
  );
}

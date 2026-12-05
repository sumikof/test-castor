// S-08 test case list (also the backdrop of the S-15 bulk confirmation at …/bulk-confirm).
//
// Filters and bulk actions are plain GET forms, so everything works without JavaScript. With
// JavaScript, a filter select applies itself, the forms navigate client-side, and the bulk bar
// counts the selection (read from the checkboxes themselves, so boxes ticked before hydration count).
import { Link, useRouter } from '@void/react';
import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { BULK_ACTIONS, CATEGORIES, OWNERSHIPS, STATUSES } from '../../schemas/enums';
import type { Category, Ownership, Status } from '../../schemas/enums';
import { BULK_ACTION_LABEL, CATEGORY_LABEL, CATEGORY_SHORT, formatDateTime, formatRelativeTime } from '../format';
import { hasActiveFilter, listQueryPairs, listUrl, withSearch } from '../testcase-list';
import type { ListFilters } from '../testcase-list';
import { projectUrls, testCaseUrls } from '../urls';
import type { FrameProject } from './frame';
import { PageFrame, useCapabilities } from './frame';
import { replayEarlyChange, useHydrated } from './hydrated';

export interface TestCaseListItem {
  id: string;
  title: string;
  target: string | null;
  category: Category;
  status: Status;
  ownership: Ownership;
  drift: boolean;
  isStale: boolean;
  updatedAt: number;
}

export interface SyncSummary {
  origins: Array<{ origin: string; lastCommittedAt: number; created: number; changed: number; staled: number }>;
  drift: number;
  stale: number;
}

export interface TestCaseListProps {
  project: FrameProject;
  filters: ListFilters;
  cursor: string | null;
  limit: number;
  items: Array<TestCaseListItem>;
  total: number;
  nextCursor: string | null;
  sync: SyncSummary;
  now: number;
}

/** GET submit of a form as a client-side visit (the URL the browser would have built). */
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

/** Drops "すべて" and empty filter values, so the URL only carries active filters. */
function activeFiltersOnly(params: URLSearchParams): URLSearchParams {
  return new URLSearchParams([...params].filter(([, v]) => v !== 'all' && v.trim() !== ''));
}

function SyncSummaryPanel({ pid, sync }: { pid: string; sync: SyncSummary }) {
  const created = sync.origins.reduce((sum, o) => sum + o.created, 0);
  return (
    <div className="sync-summary" data-testid="sync-summary">
      {sync.origins.map((o) => (
        <div key={o.origin} className="sync-summary-origin">
          <span className="sync-summary-origin-name">{o.origin}</span>
          <span data-testid={`sync-last-time-${o.origin}`}>最終同期: {formatDateTime(o.lastCommittedAt)}</span>
          <span>
            (新規 {o.created} / 変更 {o.changed} / stale {o.staled})
          </span>
        </div>
      ))}
      <div className="sync-summary-counts">
        <Link href={listUrl(pid, { filters: { status: 'draft', ownership: 'machine' } })} data-testid="sync-new-count">
          新規: {created}件
        </Link>
        <Link href={listUrl(pid, { filters: { drift: true } })} data-testid="sync-drift-count">
          drift: {sync.drift}件
        </Link>
        <Link href={listUrl(pid, { filters: { is_stale: true } })} data-testid="sync-stale-count">
          stale: {sync.stale}件
        </Link>
      </div>
    </div>
  );
}

const boolText = (v: boolean | undefined) => (v === undefined ? undefined : String(v));

const BOOL_OPTIONS = [
  { value: 'true', label: 'あり' },
  { value: 'false', label: 'なし' },
];

function FilterSelect(props: {
  id: string;
  name: string;
  label: string;
  current: string | undefined;
  options: ReadonlyArray<{ value: string; label: string }>;
  onApply: (form: HTMLFormElement) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <select
        id={props.id}
        name={props.name}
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
        <option value="all">すべて</option>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function FilterForm({ pid, filters }: { pid: string; filters: ListFilters }) {
  const list = listUrl(pid);
  const visit = useGetFormVisit(projectUrls(pid).testcases, activeFiltersOnly);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    visit(e.currentTarget);
  };
  return (
    <div className="filter-panel">
      {/* Keyed by the applied filters: after a visit (e.g. "clear") the controls show the new state. */}
      <form
        key={JSON.stringify(filters)}
        method="get"
        action={list}
        className="filter-form"
        data-testid="filter-form"
        role="search"
        aria-label="テストケースの絞り込み"
        onSubmit={onSubmit}
      >
        <FilterSelect
          id="filter-status"
          name="status"
          label="ステータス"
          current={filters.status}
          options={STATUSES.map((s) => ({ value: s, label: s }))}
          onApply={visit}
        />
        <FilterSelect
          id="filter-category"
          name="category"
          label="カテゴリ"
          current={filters.category}
          options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
          onApply={visit}
        />
        <FilterSelect
          id="filter-ownership"
          name="ownership"
          label="所有権"
          current={filters.ownership}
          options={OWNERSHIPS.map((o) => ({ value: o, label: o }))}
          onApply={visit}
        />
        <FilterSelect
          id="filter-drift"
          name="drift"
          label="drift"
          current={boolText(filters.drift)}
          options={BOOL_OPTIONS}
          onApply={visit}
        />
        <FilterSelect
          id="filter-stale"
          name="is_stale"
          label="stale"
          current={boolText(filters.is_stale)}
          options={BOOL_OPTIONS}
          onApply={visit}
        />
        <div className="field">
          <label htmlFor="filter-target">target</label>
          <input
            id="filter-target"
            name="target"
            type="search"
            defaultValue={filters.target ?? ''}
            placeholder="クラス・メソッド名で絞り込み"
            data-testid="filter-target"
          />
        </div>
        <button type="submit" className="btn btn-secondary" data-testid="btn-apply-filters">
          絞り込む
        </button>
      </form>
      <Link href={list} className="hint" data-testid="btn-clear-filters">
        フィルタをクリア
      </Link>
    </div>
  );
}

const BULK_FORM_ID = 'bulk-form';

function BulkBar(props: {
  pid: string;
  hiddenQuery: Array<[string, string]>;
  selected: number;
  rows: number;
  onSelectAll: (checked: boolean) => void;
}) {
  const hydrated = useHydrated();
  const [menuOpen, setMenuOpen] = useState(false);
  const visit = useGetFormVisit(projectUrls(props.pid).bulkConfirm);
  // Without JavaScript the action buttons are always shown (nothing could open the menu).
  const listHidden = hydrated && !menuOpen;
  return (
    <form
      id={BULK_FORM_ID}
      method="get"
      action={projectUrls(props.pid).bulkConfirm}
      className="bulk-bar"
      data-testid="bulk-bar"
    >
      {props.hiddenQuery.map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <label className="bulk-bar-select-all">
        <input
          type="checkbox"
          data-testid="checkbox-select-all"
          checked={props.rows > 0 && props.selected === props.rows}
          onChange={(e) => props.onSelectAll(e.currentTarget.checked)}
          disabled={!hydrated}
        />
        全選択
      </label>
      <span data-testid="selected-count" aria-live="polite">
        選択中: {props.selected}件
      </span>
      <div className="bulk-action-menu">
        <button
          type="button"
          className="btn btn-secondary"
          data-testid="btn-bulk-action"
          disabled={props.selected === 0}
          aria-expanded={menuOpen}
          aria-controls="bulk-action-list"
          onClick={() => setMenuOpen((open) => !open)}
        >
          承認 ▼
        </button>
        <div className="bulk-action-list" id="bulk-action-list" hidden={listHidden}>
          {BULK_ACTIONS.map((action) => (
            <button
              key={action}
              type="submit"
              name="action"
              value={action}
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
    </form>
  );
}

function TestCaseTable(props: {
  pid: string;
  items: ReadonlyArray<TestCaseListItem>;
  selectable: boolean;
  now: number;
}) {
  return (
    <div className="table-scroll">
      <table data-testid="testcase-table" className="testcase-table">
        <thead>
          <tr>
            {props.selectable && (
              <th>
                <span className="visually-hidden">選択</span>
              </th>
            )}
            <th data-testid="th-title">タイトル</th>
            <th data-testid="th-target">target</th>
            <th data-testid="th-category">カテゴリ</th>
            <th data-testid="th-status">ステータス</th>
            <th data-testid="th-updated">更新日時</th>
          </tr>
        </thead>
        <tbody>
          {props.items.map((row) => (
            <tr key={row.id} className="testcase-row" data-testid={`testcase-row-${row.id}`}>
              {props.selectable && (
                <td>
                  <input
                    type="checkbox"
                    name="ids[]"
                    value={row.id}
                    form={BULK_FORM_ID}
                    data-bulk-row=""
                    aria-label={`${row.title} を選択`}
                    data-testid={`checkbox-row-${row.id}`}
                  />
                </td>
              )}
              <td>
                <Link
                  href={testCaseUrls(props.pid, row.id).detail}
                  className="cell-title"
                  data-testid={`cell-title-${row.id}`}
                  title={row.title}
                >
                  {row.title}
                </Link>
              </td>
              <td className="cell-wrap" data-testid={`cell-target-${row.id}`}>
                {row.target ?? '—'}
              </td>
              <td>
                <span className="badge" data-testid={`cell-category-${row.id}`}>
                  {CATEGORY_SHORT[row.category]}
                </span>
              </td>
              <td className="cell-status">
                <span className={`badge badge-${row.status}`} data-testid={`cell-status-${row.id}`}>
                  {row.status}
                </span>{' '}
                <span
                  className="ownership-icon"
                  data-testid={`cell-ownership-${row.id}`}
                  title={row.ownership}
                  aria-label={row.ownership}
                >
                  {row.ownership === 'machine' ? '👻' : '👤'}
                </span>{' '}
                {row.drift && (
                  <span className="badge badge-drift" data-testid={`badge-drift-${row.id}`} title="drift">
                    ⚡
                  </span>
                )}{' '}
                {row.isStale && (
                  <span className="badge badge-stale" data-testid={`badge-stale-${row.id}`} title="stale">
                    🔺
                  </span>
                )}
              </td>
              <td data-testid={`cell-updated-${row.id}`}>{formatRelativeTime(row.updatedAt, props.now)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Selection count of the row checkboxes inside `ref`, kept in sync with the DOM. */
function useRowSelection() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const listeners = useRef(new Set<() => void>());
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
    refresh();
  };
  return { ref: setContainer, selected, rows, refresh, selectAll };
}

export function TestCaseListPage(props: TestCaseListProps & { children?: ReactNode }) {
  const { project, filters, items } = props;
  const canWrite = useCapabilities().allows('testcase.write');
  const pid = project.id;
  const selection = useRowSelection();
  const isEmpty = items.length === 0;
  const pageQuery = { filters, limit: props.limit };
  return (
    <PageFrame project={project}>
      <div className="page-header">
        <Link href="/projects" data-testid="link-back-to-project">
          ← <span data-testid="project-name">{project.name}</span>
        </Link>
        {canWrite && (
          <Link href={projectUrls(pid).newTestCase} className="btn btn-primary" data-testid="btn-create-testcase">
            + 新規作成
          </Link>
        )}
      </div>
      <h1 className="visually-hidden">テストケース一覧</h1>
      <div id="testcase-list-section" data-testid="testcase-list-section">
        {props.sync.origins.length > 0 && <SyncSummaryPanel pid={pid} sync={props.sync} />}
        <FilterForm pid={pid} filters={filters} />
        <p className="testcase-count-line">
          該当件数: <span data-testid="testcase-count">{props.total}</span>件
        </p>
        <div ref={selection.ref} onChange={selection.refresh}>
          {canWrite && !isEmpty && (
            <BulkBar
              pid={pid}
              hiddenQuery={listQueryPairs({ ...pageQuery, cursor: props.cursor ?? undefined })}
              selected={selection.selected}
              rows={selection.rows}
              onSelectAll={selection.selectAll}
            />
          )}
          {isEmpty ? (
            hasActiveFilter(filters) ? (
              <div className="empty-state" data-testid="empty-state-filtered">
                <p>該当するテストケースがありません</p>
                <p className="hint">上のフィルタをクリアすると全件を表示できます</p>
              </div>
            ) : (
              <div className="empty-state" data-testid="empty-state">
                <p>テストケースがありません</p>
                {canWrite && (
                  <Link
                    href={projectUrls(pid).newTestCase}
                    className="btn btn-primary"
                    data-testid="empty-state-create"
                  >
                    最初のテストケースを作成しましょう
                  </Link>
                )}
              </div>
            )
          ) : (
            <div className="testcase-results">
              <TestCaseTable pid={pid} items={items} selectable={canWrite} now={props.now} />
              <nav className="pagination" data-testid="pagination" aria-label="ページ送り">
                {props.cursor && (
                  <Link href={listUrl(pid, pageQuery)} className="btn btn-secondary" data-testid="link-back-to-top">
                    先頭に戻る
                  </Link>
                )}
                {props.nextCursor ? (
                  <Link
                    href={listUrl(pid, { ...pageQuery, cursor: props.nextCursor })}
                    className="btn btn-secondary"
                    data-testid="btn-next-page"
                  >
                    次へ
                  </Link>
                ) : (
                  <span className="btn btn-secondary" aria-disabled="true" data-testid="btn-next-page">
                    次へ
                  </span>
                )}
              </nav>
            </div>
          )}
        </div>
      </div>
      {props.children}
    </PageFrame>
  );
}

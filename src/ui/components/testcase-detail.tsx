// S-10 test case detail: review queue bar (n / N, 前へ / 次へ), heading (id, title, labelled attributes,
// actions), drift / stale banners, tab bar and the tab panels. The status confirmation, drift acceptance
// and machine-ownership warning pages render the same shell under their dialog. Every link keeps the
// list context (`?from=`) the case was opened with. Layout follows docs/design/juice/c1-review-b.html; the
// Diff tab's decision card and line diff follow docs/design/juice/c2-drift.html (I-08).
import { Link, useLinkStatus, useRouter } from '@void/react';
import { Fragment, createContext, useContext, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { buildGherkinLines, renderGherkin } from '../../domain/gherkin';
import type { JsonObject, JsonValue } from '../../domain/json';
import type { Scenario } from '../../domain/diff';
import { diffStat } from '../../domain/line-diff';
import type { DiffRow } from '../../domain/line-diff';
import type { ParamRow } from '../../domain/testcase-rules';
import { canTransition } from '../../domain/testcase-rules';
import { STATUSES } from '../../schemas/enums';
import type { Status } from '../../schemas/enums';
import type { HistoryItem, Identity, Page, TestCase, TestCaseDiff } from '../../server/testcases';
import {
  CATEGORY_LABEL,
  HISTORY_ACTION_LABEL,
  formatConfidence,
  formatDateTimeWithZone,
  formatSinceLastSeen,
  valueText,
} from '../format';
import { primaryActionOf } from '../primary-action';
import {
  SCENARIO_FIELDS,
  SCENARIO_FIELD_LABEL,
  UNCHANGED_LABEL,
  changedFieldLabels,
  collapsedLinesText,
  diffRestText,
  diffWindow,
  fieldDiff,
  scenarioLines,
} from '../scenario-lines';
import type { ScenarioField } from '../scenario-lines';
import type { PrimaryAction } from '../primary-action';
import {
  QUEUE_END,
  filterSummary,
  isDraftReview,
  listUrlFromContext,
  parseListContext,
  withContext,
} from '../testcase-list';
import type { ReviewQueue } from '../testcase-list';
import { tagsOf } from '../testcase-form';
import { projectUrls, testCaseUrls } from '../urls';
import { DriftMarker, OwnershipPill, Pill, StaleMarker, StatusPill } from './badges';
import { CopyButton } from './copy';
import { EmptyState } from './empty-state';
import { Fingerprint } from './fingerprint';
import type { BreadcrumbItem, FrameProject } from './frame';
import { PageFrame, useCapabilities } from './frame';
import { replayEarlyChange, useHydrated } from './hydrated';
import { ChevronIcon, EyeIcon, WarnIcon } from './icons';
import { RelativeTime } from './time';

export const TABS = ['basic-info', 'gherkin', 'diff', 'history', 'identities'] as const;
export type TabName = (typeof TABS)[number];

const TAB_LABEL: Record<TabName, string> = {
  'basic-info': '基本情報',
  gherkin: 'Gherkin',
  diff: 'Diff',
  history: '変更履歴',
  identities: 'Identity',
};

export type TabData =
  | { tab: 'basic-info' }
  | { tab: 'gherkin' }
  | { tab: 'diff'; diff: TestCaseDiff; now: number }
  | { tab: 'history'; history: Page<HistoryItem>; limit: number }
  | { tab: 'identities'; identities: Array<Identity> };

/** When the case was last observed (newest identity `last_seen_at`), for the header's 観測 trace. */
export interface ObservationTrace {
  lastSeenAt: number | null;
  /** Every identity of the case is stale (no longer observed). */
  unobserved: boolean;
  now: number;
}

/** Row counts shown on the history / identity tabs (the detail page loads them; dialogs may omit them). */
export interface TabCounts {
  history: number;
  identities: number;
}

/** URLs of a detail page that keep its list context (`?from=`), so tabs and dialogs stay in the queue. */
export function detailUrls(tc: { projectId: string; id: string }, from: string) {
  const urls = testCaseUrls(tc.projectId, tc.id);
  return {
    detail: withContext(urls.detail, from),
    tab: (tab: TabName) => withContext(tab === 'basic-info' ? urls.detail : urls.tab(tab), from),
    edit: withContext(urls.edit, from),
    /** 「観測を基に編集」: the edit form prefilled from the latest observation (I-08). */
    editFromObservation: withContext(`${urls.edit}?prefill=observed` as const, from),
    statusConfirm: (to: Status, next?: string) =>
      withContext(
        next === undefined
          ? (`${urls.statusConfirm}?to=${to}` as const)
          : (`${urls.statusConfirm}?to=${to}&next=${encodeURIComponent(next)}` as const),
        from,
      ),
    acceptFingerprintConfirm: withContext(urls.acceptFingerprintConfirm, from),
    adoptObservationConfirm: withContext(urls.adoptObservationConfirm, from),
    list: listUrlFromContext(tc.projectId, from),
  };
}

/**
 * Breadcrumb of every `/testcases/:id/**` page; `current` adds a last crumb after the title (e.g. 編集).
 * テストケース goes back to the list the case was opened from (`from`: same filters and page).
 */
export function testCaseBreadcrumb(
  project: FrameProject,
  tc: TestCase,
  current?: string,
  from = '',
): Array<BreadcrumbItem> {
  const urls = detailUrls(tc, from);
  return [
    { label: 'プロジェクト', href: '/projects' },
    { label: project.name, href: projectUrls(project.id).testcases },
    { label: 'テストケース', href: urls.list, testId: 'link-back-to-list' },
    current ? { label: tc.title, href: urls.detail } : { label: tc.title },
    ...(current ? [{ label: current }] : []),
  ];
}

/**
 * Keys that change a closed select's value in place (arrows, Home / End, Page Up / Down, type-ahead):
 * a value chosen this way is only a candidate (WCAG 3.2.2), confirmed with Enter or 変更.
 */
const SELECT_BROWSE_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

const isBrowseKey = (e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
  !e.altKey && !e.ctrlKey && !e.metaKey && (SELECT_BROWSE_KEYS.has(e.key) || (e.key.length === 1 && e.key !== ' '));

/**
 * The status select. With JavaScript a choice made with the pointer (or the open list) opens the
 * confirmation at once; a value reached by browsing the closed select with the keyboard (arrows,
 * type-ahead) does not navigate (I-36, WCAG 3.2.2): Enter on the select or the 変更 button, shown
 * then, opens it. Without JavaScript the form's 変更 button is the only way (a GET to the confirmation).
 */
function StatusControl({ tc, pendingStatus, from }: { tc: TestCase; pendingStatus: Status | undefined; from: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const confirm = testCaseUrls(tc.projectId, tc.id).statusConfirm;
  const urls = detailUrls(tc, from);
  // The next change event comes from a browsing key (set on keydown, cleared by the change / pointer).
  const browsing = useRef(false);
  // A keyboard-browsed choice waiting for Enter / 変更 (null: none).
  const [candidate, setCandidate] = useState<Status | null>(null);
  const open = (to: Status | undefined) => {
    setCandidate(null);
    if (!to || to === pendingStatus) {
      return;
    }
    if (to !== tc.status) {
      void router.visit(urls.statusConfirm(to));
    } else if (pendingStatus) {
      void router.visit(urls.detail);
    }
  };
  return (
    <form
      method="get"
      action={confirm}
      className="status-form"
      data-testid="status-select-form"
      onSubmit={(e) => {
        // Hydrated, 変更 is shown only for a keyboard-browsed candidate: open it client-side.
        if (candidate) {
          e.preventDefault();
          open(candidate);
        }
      }}
    >
      <label htmlFor="select-status" className="visually-hidden">
        状態
      </label>
      {from !== '' && <input type="hidden" name="from" value={from} />}
      {/* Uncontrolled, re-created when the shown state changes (a cancelled choice resets). It shows the
          current state, also under a confirmation dialog: nothing has changed until it is confirmed. */}
      <select
        key={`${tc.status}:${tc.version}:${pendingStatus ?? ''}`}
        id="select-status"
        name="to"
        className="select select-compact"
        data-testid="select-status"
        defaultValue={tc.status}
        ref={replayEarlyChange}
        onPointerDown={() => {
          browsing.current = false;
        }}
        onBlur={() => {
          browsing.current = false;
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const to = pickStatus(e.currentTarget.value);
            if (to && to !== tc.status) {
              e.preventDefault();
              open(to);
            }
            return;
          }
          browsing.current = isBrowseKey(e);
        }}
        onChange={(e) => {
          const to = pickStatus(e.currentTarget.value);
          if (browsing.current) {
            browsing.current = false;
            setCandidate(to && to !== tc.status ? to : null);
            return;
          }
          open(to);
        }}
      >
        {STATUSES.filter((s) => canTransition(tc.status, s)).map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <button type="submit" className="btn btn-secondary" hidden={hydrated && candidate === null}>
        変更
      </button>
    </form>
  );
}

const pickStatus = (value: string): Status | undefined => STATUSES.find((s) => s === value);

function Divider() {
  return <span className="action-divider" aria-hidden="true" />;
}

/**
 * The header's action area (I-31, docs/design/juice/c3-header-a.html): one primary action per state
 * (`primaryActionOf`: archived → 復帰, stale → アーカイブ, drift → 差分を確認, draft → 承認して次へ,
 * approved → 編集; in a draft queue Identity を確認 for a stale draft), then one quiet bordered group
 * with everything else on the same row: [承認 (warned when a drift is open or the draft is stale)] · [状態 select + 変更] |
 * 編集 · アーカイブ. The status select (with its no-JS 変更 button) and アーカイブ stay visible: the
 * regression contract drives them directly, JS on and off. On the Diff tab of a drifted case the
 * decision card holds the primary, so the header has none.
 */
function DetailActions(props: {
  tc: TestCase;
  pendingStatus: Status | undefined;
  activeTab: TabName | null;
  from: string;
  queue: ReviewQueue | undefined;
  focusPrimary: boolean;
  /** 観測なし (the trace's `unobserved`): アーカイブ leads, as for stale (I-38). */
  unobserved: boolean;
}) {
  const { tc, from, queue } = props;
  const urls = detailUrls(tc, from);
  const archived = tc.status === 'archived';
  const approvable = tc.status === 'draft' && canTransition('draft', 'approved');
  const primary = primaryActionOf({ ...tc, unobserved: props.unobserved }, props.activeTab, isDraftReview(from));
  // The primary is marked for focus.ts: landing on a case of a queue (after a step) focuses it. The
  // same landing also puts `autofocus` on it in the server HTML, for keyboards without JavaScript (I-33).
  const lead = { className: 'btn btn-primary', 'data-primary-action': '', autoFocus: props.focusPrimary };
  const quiet = 'btn btn-quiet';
  const approveHref = urls.statusConfirm('approved', queue?.nextId ?? QUEUE_END);
  const nodes: Record<PrimaryAction, (primary: boolean) => ReactNode> = {
    'review-diff': (isPrimary) => (
      <Link href={urls.tab('diff')} {...(isPrimary ? lead : { className: quiet })} data-testid="btn-review-diff">
        差分を確認
      </Link>
    ),
    'review-identity': () => (
      <Link href={urls.tab('identities')} {...lead} data-testid="btn-review-identity">
        Identity を確認
      </Link>
    ),
    'approve-next': (isPrimary) =>
      isPrimary ? (
        <Link href={approveHref} {...lead} data-testid="btn-approve-next">
          {queue?.nextId ? '承認して次へ' : '承認して一覧へ'}
          <ChevronIcon dir="next" />
        </Link>
      ) : tc.drift ? (
        // A drift is still open: approving keeps it (the confirmation says so too). Warned, never primary.
        <Link
          href={approveHref}
          className="btn btn-warn-quiet"
          data-testid="btn-approve-next"
          title="drift を残したまま承認します"
        >
          <WarnIcon />
          承認<span className="visually-hidden">（drift が未解消）</span>
        </Link>
      ) : tc.isStale ? (
        // I-43: a stale draft in a queue. Approving keeps it stale (the confirmation warns too).
        <Link
          href={approveHref}
          className="btn btn-warn-quiet"
          data-testid="btn-approve-next"
          title="stale のまま承認します"
        >
          <WarnIcon />
          承認<span className="visually-hidden">（stale のまま）</span>
        </Link>
      ) : (
        <Link href={approveHref} className={quiet} data-testid="btn-approve-next">
          承認
        </Link>
      ),
    restore: () => (
      <Link href={urls.statusConfirm('draft')} {...lead} data-testid="btn-restore">
        復帰
      </Link>
    ),
    edit: (isPrimary) => (
      <Link href={urls.edit} {...(isPrimary ? lead : { className: quiet })} data-testid="btn-edit">
        編集
      </Link>
    ),
    archive: (isPrimary) => (
      <Link
        href={urls.statusConfirm('archived')}
        {...(isPrimary ? lead : { className: quiet })}
        data-testid="btn-archive"
      >
        アーカイブ
      </Link>
    ),
  };
  // Before the select: the review steps the primary did not take (差分を確認 for a drift the primary
  // passed over, 承認 of a draft). After it: 編集 · アーカイブ (an archived case has neither).
  const before: Array<PrimaryAction> = [];
  if (tc.drift && props.activeTab !== 'diff' && !archived && primary !== 'review-diff') {
    before.push('review-diff');
  }
  if (approvable && primary !== 'approve-next') {
    before.push('approve-next');
  }
  const after: Array<PrimaryAction> = archived ? [] : (['edit', 'archive'] as const).filter((a) => a !== primary);
  return (
    <div className="case-actions" role="group" aria-label="テストケースの操作">
      {primary && nodes[primary](true)}
      <div className="case-subactions" role="group" aria-label="状態の変更とその他の操作">
        {before.map((a) => (
          <Fragment key={a}>{nodes[a](false)}</Fragment>
        ))}
        {before.length > 0 && <Divider />}
        <StatusControl tc={tc} pendingStatus={props.pendingStatus} from={from} />
        {after.length > 0 && <Divider />}
        {after.map((a) => (
          <Fragment key={a}>{nodes[a](false)}</Fragment>
        ))}
      </div>
    </div>
  );
}

/**
 * The review queue bar: which list the case was opened from, its position there and 前へ / 次へ
 * (plain links: the queue works without JavaScript). Unavailable steps keep their place, disabled.
 * It sits in PageFrame's breadcrumb row (`breadcrumbAside`).
 */
function QueueNav({ tc, queue }: { tc: TestCase; queue: ReviewQueue }) {
  const step = (id: string | null, dir: 'prev' | 'next') => {
    const label = dir === 'prev' ? '前へ' : '次へ';
    const content =
      dir === 'prev' ? (
        <>
          <ChevronIcon dir="prev" />
          {label}
        </>
      ) : (
        <>
          {label}
          <ChevronIcon dir="next" />
        </>
      );
    return id ? (
      <Link
        href={detailUrls({ projectId: tc.projectId, id }, queue.from).detail}
        className="btn btn-secondary btn-sm"
        rel={dir}
        data-testid={`queue-${dir}`}
      >
        {content}
      </Link>
    ) : (
      <span className="btn btn-secondary btn-sm" aria-disabled="true" data-testid={`queue-${dir}`}>
        {content}
      </span>
    );
  };
  const filters = parseListContext(queue.from).filters;
  return (
    <nav className="case-queue" aria-label="レビューキュー" data-testid="queue-nav">
      <span className="queue-filter" data-testid="queue-filter">
        絞り込み: {filterSummary(filters)}
      </span>
      <span className="queue-position tabular" data-testid="queue-position">
        {/* 残り N 件 (this case and the ones after it): processed cases leave a filtered queue, so a
            position n / N would read 1 / N on every step (I-20). */}
        {/* A case that left the filter (just approved, archived…) is not part of what remains: say so
            instead of 「残り 0 件」 (c3-design #7). */}
        {queue.index === null ? (
          <>
            <span className="visually-hidden">このケースは一覧の条件から外れました。</span>
            <span aria-hidden="true">条件外 · </span>
            {queue.remaining > 0 ? `残り ${queue.remaining} 件` : '残りなし'}
          </>
        ) : (
          `残り ${queue.remaining} 件`
        )}
        {queue.index !== null && (
          <span className="visually-hidden">
            （該当 {queue.total} 件中 {queue.index} 件目）
          </span>
        )}
      </span>
      <span className="queue-steps">
        {step(queue.prevId, 'prev')}
        {step(queue.nextId, 'next')}
      </span>
    </nav>
  );
}

/** The drift action's verb, shared by the Diff tab, the dialog and the flash (`drift を解消しました`). */
export const DRIFT_RESOLVE_LABEL = 'drift を解消';

/**
 * One line with the origin (not on the Diff tab, whose decision card says it). Viewers get the way to
 * the Diff here; editors have it as the header's primary action (差分を確認), so it is not repeated.
 */
function DriftBanner(props: { tc: TestCase; canWrite: boolean; from: string }) {
  const { tc, from } = props;
  return (
    <div className="banner banner-warn" role="region" aria-label="drift の通知">
      <span className="banner-body">
        <span className="dot" aria-hidden="true" />
        <span>
          <strong>drift 検出:</strong> {tc.mirrorOrigin ?? 'エージェント'}{' '}
          の最新の観測が現在の仕様（canonical）と異なります。
        </span>
      </span>
      {!props.canWrite && (
        <span className="banner-actions">
          <Link href={detailUrls(tc, from).tab('diff')} className="btn btn-secondary">
            Diff を確認
          </Link>
        </span>
      )}
    </div>
  );
}

/**
 * Explains stale (the last sync of the origin did not report this case). The recommended アーカイブ is
 * the header's primary action for editors (in a draft queue 「Identity を確認」 is), so the banner only
 * links the identities (unless the header already leads there).
 */
function StaleBanner(props: { tc: TestCase; activeTab: TabName | null; canWrite: boolean; from: string }) {
  const { tc } = props;
  const archivable = props.canWrite && tc.status !== 'archived';
  // In a draft queue the header's primary is this same link (I-43): not twice.
  const identityLeads =
    props.canWrite && primaryActionOf(tc, props.activeTab, isDraftReview(props.from)) === 'review-identity';
  const showIdentity = props.activeTab !== 'identities' && !identityLeads;
  const urls = detailUrls(tc, props.from);
  return (
    <div className="banner banner-stale" role="region" aria-label="stale の通知">
      <span className="banner-body">
        <span className="dot" aria-hidden="true" />
        <span>
          <strong>stale:</strong> {tc.mirrorOrigin ?? 'エージェント'}{' '}
          の最新の同期で、このテストケースの識別子が観測されませんでした。対象のコードやテストが削除・移動された可能性があります。
          {archivable && '不要になっていればアーカイブしてください。'}
        </span>
      </span>
      {showIdentity && (
        <span className="banner-actions">
          <Link href={urls.tab('identities')} className="btn-text">
            Identity を確認
          </Link>
        </span>
      )}
    </div>
  );
}

/**
 * 観測なし (I-38): an approved case whose every live identity went stale. The sync never marks approved
 * cases stale (their canonical is protected), so without this nothing on the page would say that no
 * agent reports it any more. Same rule as the list's `unobserved=true` (`loadTrace`).
 */
function UnobservedBanner(props: {
  tc: TestCase;
  trace: ObservationTrace;
  activeTab: TabName | null;
  canWrite: boolean;
  from: string;
}) {
  const { tc, trace } = props;
  const urls = detailUrls(tc, props.from);
  const seen = trace.lastSeenAt;
  return (
    <div className="banner banner-stale" role="region" aria-label="観測なしの通知" data-testid="unobserved-banner">
      <span className="banner-body">
        <span className="dot" aria-hidden="true" />
        <span>
          <strong>観測なし:</strong> 承認済みですが、
          {tc.mirrorOrigin ? `${tc.mirrorOrigin} の同期で` : 'エージェントの同期で'}
          {seen !== null && (
            <>
              <RelativeTime at={seen} now={trace.now} titleLabel="最終観測" />
              から
            </>
          )}
          観測されていません。対象のコードやテストが削除・移動された可能性があります。
          {props.canWrite && '仕様として不要になっていればアーカイブしてください。'}
        </span>
      </span>
      {props.activeTab !== 'identities' && (
        <span className="banner-actions">
          <Link href={urls.tab('identities')} className="btn-text" data-testid="unobserved-banner-identities">
            Identity を確認
          </Link>
        </span>
      )}
    </div>
  );
}

/** 作成元 as people read it (`manual` → 手動). */
const originLabel = (origin: string) => (origin === 'manual' ? '手動' : origin);

/**
 * The 観測 attribute (docs/design/juice/c3-header-a.html): what the observations say about the case, in
 * one trace. drift「drift · 最終観測 18分前」and stale「stale（14日前から未観測）」keep the regression testids
 * (`badge-drift` / `badge-stale`); otherwise アーカイブ済, 観測なし (an approved case none of whose
 * identities is seen any more: the sync never marks approved cases stale), the observed confidence, or
 * 手動管理 (never observed). The time is the newest identity sighting (`trace`), not when the drift was
 * detected, so the drift trace names it (I-36). The text after the dot is one element: the marker is a
 * flex row whose gap would otherwise split 「drift」 and its time.
 */
function ObservationTraceView({ tc, trace }: { tc: TestCase; trace: ObservationTrace | undefined }) {
  const seen = trace?.lastSeenAt ?? null;
  const at = (text: (rel: string) => string) =>
    seen !== null && trace ? (
      <RelativeTime at={seen} now={trace.now} titleLabel="最終観測">
        {text}
      </RelativeTime>
    ) : null;
  // 「14日前から」, or 「直近の同期から」 under a minute (「たった今から」 does not read naturally).
  const since = seen !== null && trace ? formatSinceLastSeen(seen, trace.now) : '';
  if (tc.drift || tc.isStale) {
    return (
      <>
        {tc.drift && (
          <DriftMarker
            testId="badge-drift"
            label={
              <>
                <span className="dot" aria-hidden="true" />
                <span>
                  drift
                  {at((rel) => ` · 最終観測 ${rel}`)}
                </span>
              </>
            }
          />
        )}
        {tc.isStale && (
          <StaleMarker
            testId="badge-stale"
            label={
              <>
                <span className="dot" aria-hidden="true" />
                <span>
                  stale
                  {at(() => `（${since}未観測）`)}
                </span>
              </>
            }
          />
        )}
      </>
    );
  }
  if (tc.status === 'archived') {
    return <span className="marker marker-stale">アーカイブ済</span>;
  }
  if (trace?.unobserved) {
    return (
      <span className="marker marker-stale">
        <span className="dot" aria-hidden="true" />
        <span>
          観測なし
          {at(() => `（${since}）`)}
        </span>
      </span>
    );
  }
  if (tc.confidence !== null && seen !== null) {
    return (
      <span className="marker marker-confidence" title={`最終観測 ${formatDateTimeWithZone(seen)}`}>
        <span className="dot" aria-hidden="true" />
        信頼度 <span className="tabular">{formatConfidence(tc.confidence)}</span>
      </span>
    );
  }
  return <span className="marker marker-quiet">{seen === null ? '手動管理' : '観測中'}</span>;
}

function DetailHead(props: {
  tc: TestCase;
  pendingStatus: Status | undefined;
  activeTab: TabName | null;
  from: string;
  queue: ReviewQueue | undefined;
  focusPrimary: boolean;
  landed: boolean;
  trace: ObservationTrace | undefined;
}) {
  const { tc, from } = props;
  const canWrite = useCapabilities().allows('testcase.write');
  // A landing after a completed action (`?flash=`) that does not focus the queue's primary action
  // starts on the h1 in the server HTML too, so a keyboard without JavaScript does not start from the
  // top of the document (I-36; focus.ts does the same once hydrated).
  const unobserved = props.trace?.unobserved ?? false;
  const primary = canWrite ? primaryActionOf({ ...tc, unobserved }, props.activeTab, isDraftReview(from)) : null;
  const focusHeading = props.landed && !(props.focusPrimary && primary !== null);
  return (
    <>
      <div className="page-head case-head">
        <div className="page-head-top">
          <div className="page-title-group">
            <div className="page-title-row">
              <span className="case-short-id" title={tc.id}>
                {tc.id.slice(0, 8)}
              </span>
              <h1 data-testid="testcase-title" {...(focusHeading ? { tabIndex: -1, autoFocus: true } : {})}>
                {tc.title}
              </h1>
            </div>
            <dl className="case-attrs">
              <div className="case-attr">
                <dt>ステータス</dt>
                {/* Viewers get the status as text under the select's testid (the select is for editors). */}
                <dd>
                  <StatusPill status={tc.status} testId={canWrite ? undefined : 'select-status'} />
                </dd>
              </div>
              <div className="case-attr">
                <dt>作成元</dt>
                <dd>
                  <Pill tone={tc.createdOrigin === 'manual' ? 'human' : 'agent'}>{originLabel(tc.createdOrigin)}</Pill>
                </dd>
              </div>
              <div className="case-attr">
                <dt>所有</dt>
                <dd>
                  <OwnershipPill ownership={tc.ownership} testId="display-ownership" labelled />
                </dd>
              </div>
              <div className="case-attr">
                <dt>観測</dt>
                <dd>
                  <ObservationTraceView tc={tc} trace={props.trace} />
                </dd>
              </div>
            </dl>
          </div>
          {canWrite ? (
            <DetailActions
              tc={tc}
              pendingStatus={props.pendingStatus}
              activeTab={props.activeTab}
              from={from}
              queue={props.queue}
              focusPrimary={props.focusPrimary}
              unobserved={unobserved}
            />
          ) : (
            <span className="case-readonly">
              <EyeIcon />
              閲覧のみ
            </span>
          )}
        </div>
      </div>
      {/* On the Diff tab the decision card says what the drift banner would. */}
      {((tc.drift && props.activeTab !== 'diff') || tc.isStale || props.trace?.unobserved) && (
        <div className="case-banner">
          {tc.drift && props.activeTab !== 'diff' && <DriftBanner tc={tc} canWrite={canWrite} from={from} />}
          {tc.isStale && <StaleBanner tc={tc} activeTab={props.activeTab} canWrite={canWrite} from={from} />}
          {props.trace?.unobserved && (
            <UnobservedBanner tc={tc} trace={props.trace} activeTab={props.activeTab} canWrite={canWrite} from={from} />
          )}
        </div>
      )}
    </>
  );
}

function TabBar(props: { tc: TestCase; active: TabName | null; counts: TabCounts | undefined; from: string }) {
  const { tc, counts } = props;
  const urls = detailUrls(tc, props.from);
  const countOf = (tab: TabName) =>
    tab === 'history' ? counts?.history : tab === 'identities' ? counts?.identities : undefined;
  return (
    <nav className="tabs case-tabs" data-testid="tab-bar" aria-label="テストケースの表示">
      {TABS.map((tab) => {
        const count = countOf(tab);
        return (
          <Link
            key={tab}
            href={urls.tab(tab)}
            aria-current={props.active === tab ? 'page' : undefined}
            data-testid={`tab-${tab}`}
          >
            {TAB_LABEL[tab]}
            {tab === 'diff' && tc.drift && (
              <>
                <span className="dot" aria-hidden="true" />
                <span className="visually-hidden">（drift あり）</span>
              </>
            )}
            {count !== undefined && (
              <span className="count-badge">
                <span className="visually-hidden">（</span>
                {count}
                <span className="visually-hidden">件）</span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

/** Heading, breadcrumb, drift banner, tab bar and panel of every `/testcases/:id/**` detail page. */
export function DetailShell(props: {
  project: FrameProject;
  tc: TestCase;
  activeTab: TabName | null;
  pendingStatus?: Status | undefined;
  counts?: TabCounts | undefined;
  /** The list context (`?from=`; '' = the unfiltered list). */
  from?: string | undefined;
  /** The review queue position (the detail page itself with a list context; dialogs leave it out). */
  queue?: ReviewQueue | undefined;
  /** Landed here by a queue step (`?from=` and `?flash=`): the primary action gets `autofocus`. */
  focusPrimary?: boolean;
  /** Landed here after a completed action (`?flash=`): without a focused primary the h1 gets `autofocus`. */
  landed?: boolean;
  /** When the case was last observed (the header's 観測 trace; dialogs may leave it out). */
  trace?: ObservationTrace | undefined;
  children: ReactNode;
  dialog?: ReactNode;
}) {
  const { project, tc } = props;
  const from = props.from ?? '';
  return (
    <PageFrame
      project={project}
      breadcrumb={testCaseBreadcrumb(project, tc, undefined, from)}
      breadcrumbAside={props.queue && <QueueNav tc={tc} queue={props.queue} />}
      head={
        <DetailHead
          tc={tc}
          pendingStatus={props.pendingStatus}
          activeTab={props.activeTab}
          from={from}
          queue={props.queue}
          focusPrimary={props.focusPrimary ?? false}
          landed={props.landed ?? false}
          trace={props.trace}
        />
      }
    >
      <TabBar tc={tc} active={props.activeTab} counts={props.counts} from={from} />
      <div id="tab-panel" data-testid="tab-panel">
        <ContextProvider value={from}>{props.children}</ContextProvider>
      </div>
      {props.dialog}
    </PageFrame>
  );
}

/** The list context for the tab panels' own links (history paging, the Diff tab's action). */
const FromContext = createContext('');
const ContextProvider = FromContext.Provider;
const useFrom = () => useContext(FromContext);

/**
 * One tab's section and its content. The h2 (the tab name) is for the heading outline only: the tab
 * bar right above already shows the name.
 */
function TabSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section case-section" aria-label={title}>
      <h2 className="visually-hidden">{title}</h2>
      {children}
    </section>
  );
}

function ParametersTable({
  parameters,
  testId,
  rowPrefix,
}: {
  parameters: Array<ParamRow> | null;
  testId: string;
  rowPrefix?: string;
}) {
  if (!parameters || parameters.length === 0) {
    return (
      <p className="muted" data-testid={testId}>
        パラメータはありません
      </p>
    );
  }
  return (
    <div className="boxed-table stack-table">
      <table className="data-table" data-testid={testId}>
        <colgroup>
          <col className="col-param-name" />
          <col />
          <col className="col-param-expected" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">名前</th>
            <th scope="col">入力 (JSON)</th>
            <th scope="col">期待値</th>
          </tr>
        </thead>
        <tbody>
          {parameters.map((row, i) => (
            <tr key={i} data-testid={rowPrefix ? `${rowPrefix}-${i}` : undefined}>
              <td data-label="名前" className="param-name">
                {row.name ?? '—'}
              </td>
              <td data-label="入力 (JSON)" className="cell-mono">
                {valueText(row.inputs)}
              </td>
              <td data-label="期待値">{valueText(row.expected)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A path or code reference that wraps after a `/` or before a `:` / `#` instead of splitting off its last
 * characters (「RefundApi.java:8 / 8」 at 1440, c3-design #1); a piece longer than the line still breaks
 * anywhere (`.prop-row dd`).
 */
function breakableRef(text: string): ReactNode {
  return text.split(/(?<=\/)|(?=[:#])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

function sourceRefText(ref: JsonObject): string {
  const file = typeof ref.file === 'string' ? ref.file : typeof ref.path === 'string' ? ref.path : null;
  if (file) {
    return ref.line !== undefined ? `${file}:${String(ref.line)}` : file;
  }
  return JSON.stringify(ref);
}

const STEPS = [
  ['given', 'Given'],
  ['when', 'When'],
  ['then', 'Then'],
] as const;

function Subsection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="subsection">
      <h3 className="subsection-title">{title}</h3>
      {children}
    </div>
  );
}

function PropRow({
  label,
  children,
  testId,
  mono,
}: {
  label: string;
  children: ReactNode;
  testId?: string;
  mono?: boolean;
}) {
  return (
    <div className="prop-row">
      <dt>{label}</dt>
      <dd className={mono ? 'cell-mono' : undefined} data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

/** 信頼度 (0–1) as a percentage (as in the list), a small bar and the observing origin. */
function Confidence({ tc }: { tc: TestCase }) {
  if (tc.confidence === null) {
    return <span data-testid="display-confidence">—</span>;
  }
  const pct = Math.round(Math.min(1, Math.max(0, tc.confidence)) * 100);
  return (
    <div className="confidence">
      <div className="confidence-line">
        <strong className="tabular" data-testid="display-confidence">
          {formatConfidence(tc.confidence)}
        </strong>
        {/* SVG geometry, not an inline style (CSP). */}
        <svg className="confidence-meter" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
          <rect className="confidence-track" width="100" height="4" rx="2" />
          <rect className="confidence-bar" width={pct} height="4" rx="2" />
        </svg>
      </div>
      {tc.mirrorOrigin && <span className="confidence-origin">観測元: {tc.mirrorOrigin}</span>}
    </div>
  );
}

function Properties({ tc }: { tc: TestCase }) {
  return (
    <aside className="props case-props" aria-label="プロパティ">
      <div className="props-head">
        <span>プロパティ</span>
        {tc.ownership === 'machine' && <span className="props-head-note">自動観測</span>}
      </div>
      <dl>
        <PropRow label="対象" testId="display-target" mono>
          {tc.target ? breakableRef(tc.target) : '—'}
        </PropRow>
        <PropRow label="カテゴリ" testId="display-category">
          {CATEGORY_LABEL[tc.category]}
        </PropRow>
        <div className="prop-row">
          <dt>作成元</dt>
          <dd>
            <Pill tone={tc.createdOrigin === 'manual' ? 'human' : 'agent'} testId="display-origin">
              {tc.createdOrigin}
            </Pill>
          </dd>
        </div>
        <div className="prop-row">
          <dt>信頼度</dt>
          <dd>
            <Confidence tc={tc} />
          </dd>
        </div>
        <PropRow label="ソース参照" testId="display-source-ref" mono>
          {tc.sourceRef ? breakableRef(sourceRefText(tc.sourceRef)) : '—'}
        </PropRow>
        <PropRow label="バージョン" testId="display-version" mono>
          v{tc.version}
        </PropRow>
        <PropRow label="作成日時" testId="display-created-at">
          {formatDateTimeWithZone(tc.createdAt)}
        </PropRow>
        <PropRow label="更新日時" testId="display-updated-at">
          {formatDateTimeWithZone(tc.updatedAt)}
        </PropRow>
      </dl>
    </aside>
  );
}

function MetadataView({ metadata }: { metadata: TestCase['metadata'] }) {
  const tags = tagsOf(metadata);
  const other = Object.entries(metadata ?? {}).filter(([key]) => key !== 'tags');
  return (
    <div className="case-stack" data-testid="display-metadata">
      <Subsection title="タグ">
        {tags.length === 0 ? (
          <p className="muted">タグはありません</p>
        ) : (
          <div className="tag-list">
            {tags.map((t) => (
              <span key={t} className="tag" data-testid={`display-tag-${t}`}>
                {t}
              </span>
            ))}
          </div>
        )}
      </Subsection>
      {other.length > 0 && (
        <Subsection title="メタデータ">
          <div className="boxed-table stack-table">
            <table className="data-table">
              <colgroup>
                <col className="col-meta-key" />
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">キー</th>
                  <th scope="col">値</th>
                </tr>
              </thead>
              <tbody>
                {other.map(([key, value]) => (
                  <tr key={key}>
                    <td data-label="キー" className="cell-mono">
                      {key}
                    </td>
                    <td data-label="値" className="cell-mono">
                      {valueText(value)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Subsection>
      )}
    </div>
  );
}

export function BasicInfoView({ tc }: { tc: TestCase }) {
  return (
    <TabSection title="基本情報">
      <div className="case-grid" data-testid="testcase-basic-info">
        <div className="case-stack case-main">
          <Subsection title="テストステップ（Given / When / Then）">
            <div className="steps">
              {STEPS.map(([field, keyword]) => (
                <div key={field} className="step-row">
                  <div className={`step-keyword is-${field}`}>{keyword}</div>
                  <p className="step-body" data-testid={`display-${field}`}>
                    {tc[field]}
                  </p>
                </div>
              ))}
            </div>
          </Subsection>
          <Subsection title="パラメータ">
            <ParametersTable parameters={tc.parameters} testId="display-parameters" rowPrefix="param-display-row" />
          </Subsection>
          <MetadataView metadata={tc.metadata} />
        </div>
        <Properties tc={tc} />
      </div>
    </TabSection>
  );
}

const GHERKIN_KEYWORD = /^(\s*)(Feature:|Scenario Outline:|Scenario:|Examples:|Given|When|Then|And|But)(.*)$/s;

/** One Gherkin line with its keyword coloured; the text content is the line itself. */
function GherkinLine({ text, testId }: { text: string; testId?: string }) {
  const m = GHERKIN_KEYWORD.exec(text);
  return (
    <div className="gherkin-line" data-testid={testId}>
      {m ? (
        <>
          {m[1]}
          <span className="gh-kw">{m[2]}</span>
          {m[3]}
        </>
      ) : (
        text || ' '
      )}
    </div>
  );
}

function GherkinTab({ tc }: { tc: TestCase }) {
  const input = {
    title: tc.title,
    target: tc.target,
    given: tc.given,
    when: tc.when,
    then: tc.then,
    parameters: tc.parameters,
  };
  const lines = buildGherkinLines(input);
  const raw = renderGherkin(input);
  // B-15: the on-screen Examples are the copied text's own lines.
  const rawLines = raw.split('\n');
  const examplesAt = rawLines.findIndex((line) => line.trim() === 'Examples:');
  const examples = lines.isOutline && examplesAt >= 0 ? rawLines.slice(examplesAt + 1) : null;
  return (
    <TabSection title="Gherkin">
      <div className="code-card" data-testid="gherkin-tab-content">
        <div className="code-card-head">
          <span className="code-card-label">{lines.isOutline ? 'Scenario Outline（Examples あり）' : 'Scenario'}</span>
          <CopyButton text={raw} testId="btn-copy-gherkin" label="コピー" />
        </div>
        <div className="gherkin-code" data-testid="gherkin-content" data-raw={JSON.stringify(raw)}>
          <GherkinLine text={lines.feature} testId="gherkin-feature" />
          <GherkinLine text="" />
          <GherkinLine
            text={lines.scenario}
            testId={lines.isOutline ? 'gherkin-scenario-outline' : 'gherkin-scenario'}
          />
          <GherkinLine text={lines.given} testId="gherkin-given" />
          <GherkinLine text={lines.when} testId="gherkin-when" />
          <GherkinLine text={lines.then} testId="gherkin-then" />
          {examples && (
            <>
              <GherkinLine text="" />
              <GherkinLine text="    Examples:" />
              <div className="gherkin-examples" data-testid="gherkin-examples">
                {examples.map((line, i) => (
                  <GherkinLine key={i} text={line} />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </TabSection>
  );
}

/** The 観測内容を採用 verb, shared by the Diff tab, its dialog and the queue labels. */
export const ADOPT_OBSERVATION_LABEL = '観測内容を採用';

export { changedFieldLabels } from '../scenario-lines';

/** A queue step's confirm label: 「{verb}して次へ」 / 「{verb}して一覧へ」 with a list context, else the verb. */
export function queueStepLabel(verb: string, next: string | null): string {
  return next === null ? verb : next === QUEUE_END ? `${verb}して一覧へ` : `${verb}して次へ`;
}

/** The confirm dialogs' note that the step continues the queue (I-20); nothing without a list context. */
export function QueueAdvanceNote({ next, verb }: { next: string | null; verb: string }) {
  if (next === null) {
    return null;
  }
  return (
    <li data-testid="queue-advance-note">
      {next === QUEUE_END
        ? `${verb}後、一覧に戻ります（最後のケースです）`
        : `${verb}後、一覧の次のテストケースを開きます`}
    </li>
  );
}

/** One line's text with the changed part of a del / add pair emphasised. */
function RowText({ row }: { row: DiffRow }) {
  if (row.kind === 'ctx') {
    return <>{row.text || ' '}</>;
  }
  return (
    <>
      {row.segments.map((segment, i) =>
        segment.changed ? (
          <mark key={i} className="diff-inline">
            {segment.text}
          </mark>
        ) : (
          segment.text
        ),
      )}
    </>
  );
}

const ROW_TEST_ID = { del: 'diff-line-removed', add: 'diff-line-added', ctx: 'diff-line-context' } as const;

function DiffLine({ row, testId }: { row: DiffRow; testId?: string | undefined }) {
  const sign = row.kind === 'del' ? '-' : row.kind === 'add' ? '+' : ' ';
  const label = row.kind === 'del' ? '削除: ' : row.kind === 'add' ? '追加: ' : '';
  return (
    <div className={`diff-line is-${row.kind}`} data-testid={testId}>
      <span className="diff-sign" aria-hidden="true">
        {sign}
      </span>
      <span className="diff-text">
        {label && <span className="visually-hidden">{label}</span>}
        <RowText row={row} />
      </span>
    </div>
  );
}

const NONE_ROW: DiffRow = { kind: 'ctx', text: '（なし）' };

function DiffCard(props: { field: ScenarioField; changed: boolean; stat: string; children: ReactNode }) {
  const { field, changed, children } = props;
  return (
    <div className={changed ? 'diff-card is-changed' : 'diff-card'} data-testid={`diff-section-${field}`}>
      <div className="diff-card-head">
        <span className="diff-card-name">
          <span>{SCENARIO_FIELD_LABEL[field]}</span>
          <span className={changed ? 'diff-tag is-changed' : 'diff-tag'}>{changed ? '差分あり' : UNCHANGED_LABEL}</span>
        </span>
        <span className="diff-stat">{props.stat}</span>
      </div>
      {children}
    </div>
  );
}

/** A collapsed run of unchanged lines (I-36). */
function DiffGapLine({ count }: { count: number }) {
  return (
    <div className="diff-line is-gap" data-testid="diff-gap">
      <span className="diff-sign" aria-hidden="true">
        ⋯
      </span>
      <span className="diff-text">{collapsedLinesText(count)}</span>
    </div>
  );
}

/**
 * A field's rows as drawn (I-36): the changes with their context, long unchanged runs collapsed, at
 * most `DIFF_MAX_ROWS` rows and a note for the rest. The full texts are on the 基本情報 / Gherkin tabs
 * and in the edit form, so nothing needs JavaScript to expand.
 */
function DiffRows({ rows, marked }: { rows: ReadonlyArray<DiffRow>; marked: boolean }) {
  const { items, rest } = diffWindow(rows);
  return (
    <>
      <div className="diff-lines" data-testid={marked ? undefined : 'diff-no-change'}>
        {items.map((item, i) =>
          item.kind === 'gap' ? (
            <DiffGapLine key={i} count={item.count} />
          ) : (
            <DiffLine key={i} row={item} testId={marked ? ROW_TEST_ID[item.kind] : undefined} />
          ),
        )}
      </div>
      {rest && (
        <p className="diff-rest" data-testid="diff-rest">
          {diffRestText(rest)}。全文は基本情報タブと編集画面にあります
        </p>
      )}
    </>
  );
}

/** One compared field: its line diff when it changed, else its current lines as context. */
function FieldDiff({
  field,
  current,
  observed,
  changed,
}: {
  field: ScenarioField;
  current: Scenario;
  observed: Scenario;
  changed: boolean;
}) {
  if (!changed) {
    const lines = scenarioLines(current, field);
    return (
      <DiffCard field={field} changed={false} stat="0 変更">
        <DiffRows
          rows={lines.length === 0 ? [NONE_ROW] : lines.map((text): DiffRow => ({ kind: 'ctx', text }))}
          marked={false}
        />
      </DiffCard>
    );
  }
  let rows = fieldDiff(current, observed, field);
  const { dels, adds } = diffStat(rows);
  if (dels + adds === 0) {
    // Only the empty form differs (no parameters vs an empty list): show both values.
    rows = [
      {
        kind: 'del',
        text: canonicalText(current[field]),
        segments: [{ text: canonicalText(current[field]), changed: false }],
      },
      {
        kind: 'add',
        text: valueText(observed[field]),
        segments: [{ text: valueText(observed[field]), changed: false }],
      },
    ];
  }
  const stat = diffStat(rows);
  return (
    <DiffCard field={field} changed stat={`-${stat.dels} / +${stat.adds}`}>
      <DiffRows rows={rows} marked />
    </DiffCard>
  );
}

/** A canonical value as one line (no parameters: （なし）). */
function canonicalText(value: unknown): string {
  return value === null || value === undefined || (Array.isArray(value) && value.length === 0)
    ? '（なし）'
    : valueText(value);
}

type LatestObservation = NonNullable<TestCaseDiff['latest']>;

/**
 * The drift decision (I-08): what differs, who observed it when, the fingerprint change, and the three
 * ways out, each with its consequence. When the content already matches (e.g. after 「観測を基に編集」)
 * only the acceptance is left, as the primary.
 *
 * I-43: a human-owned case (people edited it, or created it by hand) would lose those edits to
 * 「観測内容を採用」, so there the adoption is not the primary: 「現在の仕様を維持」 is shown as the
 * recommended way, and the queue's focus (`data-primary-action`) lands on the card's heading, the
 * place to start reading the diff. Enter there does nothing, so Enter → Enter → Enter from the queue
 * cannot overwrite the human edits. A machine-owned case keeps 「観測内容を採用」 as the primary (its
 * content is the agent's own).
 */
function DriftDecision({ tc, latest, now }: { tc: TestCase; latest: LatestObservation; now: number }) {
  const canWrite = useCapabilities().allows('testcase.write');
  const urls = detailUrls(tc, useFrom());
  const titleId = useId();
  const changed = changedFieldLabels(latest.diff);
  const matches = changed.length === 0;
  const humanEdits = !matches && tc.ownership === 'human';
  const adoptLeads = !matches && !humanEdits;
  const keepLeads = matches || humanEdits;
  return (
    <section className="decision-card" aria-labelledby={titleId} data-testid="drift-decision">
      <div className="decision-head">
        <h3
          id={titleId}
          className="decision-title"
          data-testid="drift-decision-title"
          {...(humanEdits && canWrite ? { tabIndex: -1, 'data-primary-action': '' } : {})}
        >
          <span className="dot" aria-hidden="true" />
          {matches
            ? '現在の仕様は最新の観測と一致しています（fingerprint だけが未採用です）'
            : `${changed.length} フィールドに差分があります（${changed.join('・')}）`}
        </h3>
        <div className="decision-meta">
          <span className="decision-meta-item">
            最新の観測:
            <Pill tone="agent" testId="diff-origin">
              {latest.origin}
            </Pill>
          </span>
          <span className="decision-meta-item">
            観測時刻:
            <strong className="tabular">
              <RelativeTime at={latest.observedAt} now={now} testId="diff-observed-at" />
            </strong>
          </span>
          <span className="decision-meta-item decision-fp">
            fingerprint: <Fingerprint value={tc.fingerprint} className="decision-fp-value" />
            <span aria-hidden="true">→</span>
            <span className="visually-hidden">から</span>
            <Fingerprint value={latest.fingerprint} className="decision-fp-value" />
          </span>
        </div>
      </div>
      {canWrite && (
        <div className={matches ? 'decision-options is-single' : 'decision-options'}>
          {!matches && (
            <>
              <div className={adoptLeads ? 'decision-option is-primary' : 'decision-option'}>
                <p className="decision-option-desc">
                  <strong>最新の観測をそのまま反映</strong>
                  {changed.join('・')} を観測内容で上書きし、drift を解消します。
                  {humanEdits && (
                    <span className="decision-option-loss" data-testid="adopt-loses-human-edits">
                      人が編集した内容は失われます。
                    </span>
                  )}
                </p>
                <Link
                  href={urls.adoptObservationConfirm}
                  className={adoptLeads ? 'btn btn-primary' : 'btn btn-secondary'}
                  data-primary-action={adoptLeads ? '' : undefined}
                  data-testid="btn-adopt-observation"
                >
                  {ADOPT_OBSERVATION_LABEL}
                </Link>
              </div>
              <div className="decision-option">
                <p className="decision-option-desc">
                  <strong>観測をたたき台にして調整</strong>
                  最新の観測を事前入力した編集画面を開き、直して保存します。
                </p>
                <Link
                  href={urls.editFromObservation}
                  className="btn btn-secondary"
                  data-testid="btn-edit-from-observation"
                >
                  観測を基に編集
                </Link>
              </div>
            </>
          )}
          <div className={keepLeads ? 'decision-option is-primary' : 'decision-option'}>
            <p className="decision-option-desc">
              <strong>{matches ? 'fingerprint を採用' : '現在の仕様を維持'}</strong>
              {matches
                ? '内容は変えず、最新の観測の fingerprint を採用して drift を解消します。'
                : '仕様は変えず、現在の仕様を正として drift だけを解消します。'}
            </p>
            <Link
              href={urls.acceptFingerprintConfirm}
              className={keepLeads ? 'btn btn-primary' : 'btn btn-secondary'}
              data-primary-action={matches ? '' : undefined}
              data-testid="btn-accept-fingerprint"
            >
              {matches ? DRIFT_RESOLVE_LABEL : `${DRIFT_RESOLVE_LABEL}（現在の仕様を維持）`}
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}

function DiffTab({ tc, diff, now }: { tc: TestCase; diff: TestCaseDiff; now: number }) {
  const c = diff.canonical;
  if (!diff.hasDrift || !diff.latest) {
    return (
      <TabSection title="Diff">
        <div className="case-stack" data-testid="diff-tab-content">
          <div className="banner banner-info">
            <span className="banner-body" data-testid="diff-no-drift">
              {diff.hasDrift
                ? 'drift が記録されていますが、比較できる観測がありません。canonical（現在の仕様）を表示しています。'
                : '現在 drift は発生していません。canonical（現在の仕様）を表示しています。'}
            </span>
          </div>
          {STEPS.map(([field]) => (
            <div key={field} className="diff-card">
              <div className="diff-card-head">
                <span>{SCENARIO_FIELD_LABEL[field]}</span>
                <span className="diff-stat">canonical</span>
              </div>
              <div className="diff-lines">
                <div className="diff-line is-ctx">
                  <span className="diff-sign" aria-hidden="true">
                    {' '}
                  </span>
                  <span className="diff-text" data-testid={`canonical-${field}`}>
                    {c[field]}
                  </span>
                </div>
              </div>
            </div>
          ))}
          <Subsection title="パラメータ">
            <ParametersTable parameters={c.parameters ?? null} testId="canonical-parameters" />
          </Subsection>
        </div>
      </TabSection>
    );
  }
  const latest = diff.latest;
  return (
    <TabSection title="Diff">
      <div data-testid="diff-tab-content">
        <DriftDecision tc={tc} latest={latest} now={now} />
        <div className="diff-toolbar">
          <span data-testid="diff-header">
            <strong>現在の仕様</strong>（canonical）と <strong>最新の観測</strong>（{latest.origin}）の行単位の差分
          </span>
          <span className="diff-legend" aria-hidden="true">
            <span className="diff-legend-item">
              <span className="diff-swatch is-del" />
              現在の仕様（削除）
            </span>
            <span className="diff-legend-item">
              <span className="diff-swatch is-add" />
              最新の観測（追加）
            </span>
          </span>
        </div>
        <div className="case-stack diff-cards">
          {SCENARIO_FIELDS.map((field) => (
            <FieldDiff
              key={field}
              field={field}
              current={c}
              observed={latest.scenario}
              changed={latest.diff[field] !== undefined}
            />
          ))}
        </div>
      </div>
    </TabSection>
  );
}

/** A history delta entry `{ before, after }` (anything else is shown as the new value). */
interface FieldChangeView {
  before: JsonValue | undefined;
  after: JsonValue | undefined;
}

function fieldChange(value: JsonValue): FieldChangeView {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return { before: value.before, after: value.after };
  }
  return { before: undefined, after: value };
}

const isEmptyDelta = (value: JsonValue | undefined) => value === undefined || value === null || value === '';

const deltaText = (value: JsonValue | undefined) => (isEmptyDelta(value) ? '—' : valueText(value));

function HistoryEntry({ item }: { item: HistoryItem }) {
  const isToken = item.actor.startsWith('token:');
  const showDelta = item.action !== 'created' && item.action !== 'imported';
  const deltas = showDelta ? Object.entries(item.delta) : [];
  return (
    <li className="timeline-item" data-testid="history-entry" data-history-id={item.id}>
      <span className={isToken ? 'timeline-dot is-agent' : 'timeline-dot is-human'} aria-hidden="true" />
      <div className="timeline-head">
        <span className="action-tag" data-testid="history-action">
          {HISTORY_ACTION_LABEL[item.action]}
        </span>
        <span className={isToken ? 'pill pill-agent' : 'pill pill-human'}>
          <span className="dot" aria-hidden="true" />
          {/* The regression contract reads the legacy glyph; it stays out of sight and of the a11y tree. */}
          <span className="visually-hidden" data-testid="history-actor-icon" aria-hidden="true">
            {isToken ? '🤖' : '👤'}
          </span>
          <span className="visually-hidden">{isToken ? 'エージェント（トークン）: ' : 'ユーザー: '}</span>
          <span data-testid="history-actor">{isToken ? `token:${item.actorDisplay}` : item.actorDisplay}</span>
        </span>
        <span className="timeline-time" data-testid="history-datetime">
          {formatDateTimeWithZone(item.createdAt)}
        </span>
      </div>
      {item.action === 'imported' && (
        <div className="change-box">
          <p className="change-row" data-testid="history-initial-import">
            初回取り込み
          </p>
        </div>
      )}
      {showDelta && deltas.length > 0 && (
        <div className="change-box" data-testid="history-delta">
          {deltas.map(([field, value]) => {
            const change = fieldChange(value);
            return (
              <div key={field} className="change-row">
                <span className="change-field" data-testid="history-delta-field">
                  {field}
                </span>
                {/* An empty old value is shown as a plain dash, not in the deletion colour. */}
                <span
                  className={isEmptyDelta(change.before) ? 'change-before is-empty' : 'change-before'}
                  data-testid="history-delta-before"
                >
                  <span className="visually-hidden">変更前: </span>
                  {deltaText(change.before)}
                </span>
                <span className="change-arrow" aria-hidden="true">
                  →
                </span>
                <span className="change-after" data-testid="history-delta-after">
                  <span className="visually-hidden">変更後: </span>
                  {deltaText(change.after)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </li>
  );
}

function HistoryTab({ tc, history, limit }: { tc: TestCase; history: Page<HistoryItem>; limit: number }) {
  const from = useFrom();
  const next =
    history.hasMore && history.nextCursor
      ? withContext(
          `${testCaseUrls(tc.projectId, tc.id).tab('history')}&cursor=${encodeURIComponent(history.nextCursor)}&limit=${limit}` as const,
          from,
        )
      : null;
  return (
    <TabSection title="変更履歴">
      <div data-testid="history-tab-content">
        {history.items.length === 0 ? (
          <EmptyState description="変更履歴はありません" descriptionTestId="history-empty" />
        ) : (
          <ol className="timeline" data-testid="history-list">
            {history.items.map((item) => (
              <HistoryEntry key={item.id} item={item} />
            ))}
          </ol>
        )}
        {next && <LoadMoreHistory href={next} />}
      </div>
    </TabSection>
  );
}

function LoadMoreHistory({ href }: { href: `/projects/${string}/testcases/${string}?${string}` }) {
  const { pending } = useLinkStatus(href);
  return (
    <p className="timeline-foot btn-row">
      <Link href={href} className="btn btn-secondary" data-testid="btn-load-more-history">
        さらに読み込む
      </Link>
      <span className="muted" data-testid="history-loading" role="status" hidden={!pending}>
        読み込み中…
      </span>
    </p>
  );
}

function IdentityTab({ identities }: { identities: Array<Identity> }) {
  return (
    <TabSection title="Identity">
      <div data-testid="identity-tab-content">
        {identities.length === 0 ? (
          <EmptyState description="Identity 情報はありません" descriptionTestId="identity-empty" />
        ) : (
          <div className="boxed-table stack-table">
            <table className="data-table" data-testid="identity-table">
              <colgroup>
                <col className="col-identity-origin" />
                <col />
                <col className="col-identity-seen" />
                <col className="col-identity-state" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">origin</th>
                  <th scope="col">external_ref</th>
                  <th scope="col">最終観測</th>
                  <th scope="col">状態</th>
                </tr>
              </thead>
              <tbody>
                {identities.map((row) => (
                  <tr key={row.id} data-testid={`identity-row-${row.id}`}>
                    <td data-label="origin">
                      <Pill tone="agent" testId={`identity-origin-${row.id}`}>
                        {row.origin}
                      </Pill>
                    </td>
                    <td data-label="external_ref" className="cell-mono" data-testid={`identity-ref-${row.id}`}>
                      {row.externalRef}
                    </td>
                    <td data-label="最終観測" className="tabular" data-testid={`identity-last-seen-${row.id}`}>
                      {row.lastSeenAt ? formatDateTimeWithZone(row.lastSeenAt) : '—'}
                    </td>
                    <td data-label="状態">
                      {row.isStale ? (
                        <StaleMarker testId={`identity-stale-${row.id}`} />
                      ) : (
                        <Pill tone="success" testId={`identity-stale-${row.id}`}>
                          有効
                        </Pill>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </TabSection>
  );
}

export function TabPanel({ tc, data }: { tc: TestCase; data: TabData }) {
  switch (data.tab) {
    case 'gherkin':
      return <GherkinTab tc={tc} />;
    case 'diff':
      return <DiffTab tc={tc} diff={data.diff} now={data.now} />;
    case 'history':
      return <HistoryTab tc={tc} history={data.history} limit={data.limit} />;
    case 'identities':
      return <IdentityTab identities={data.identities} />;
    default:
      return <BasicInfoView tc={tc} />;
  }
}

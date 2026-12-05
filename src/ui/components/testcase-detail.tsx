// S-10 test case detail: header (status, ownership, badges, actions), tab bar and the tab panels.
// The status confirmation, drift acceptance and edit pages render the same shell.
import { Link, useLinkStatus, useRouter } from '@void/react';
import type { ReactNode } from 'react';
import { buildExamplesTable, buildGherkinLines, renderGherkin } from '../../domain/gherkin';
import type { JsonObject, JsonValue } from '../../domain/json';
import type { ParamRow } from '../../domain/testcase-rules';
import { STATUSES } from '../../schemas/enums';
import type { Status } from '../../schemas/enums';
import type { HistoryItem, Identity, Page, TestCase, TestCaseDiff } from '../../server/testcases';
import { canTransition } from '../../domain/testcase-rules';
import { CATEGORY_LABEL, HISTORY_ACTION_LABEL, formatDateTime, valueText } from '../format';
import { tagsOf } from '../testcase-form';
import { projectUrls, testCaseUrls } from '../urls';
import { CopyButton } from './copy';
import type { FrameProject } from './frame';
import { PageFrame, useCapabilities } from './frame';
import { replayEarlyChange, useHydrated } from './hydrated';

export const TABS = ['basic-info', 'gherkin', 'diff', 'history', 'identities'] as const;
export type TabName = (typeof TABS)[number];

const TAB_LABEL: Record<TabName, string> = {
  'basic-info': '基本情報',
  gherkin: 'Gherkin',
  diff: '構造化Diff',
  history: '変更履歴',
  identities: 'Identity情報',
};

export type TabData =
  | { tab: 'basic-info' }
  | { tab: 'gherkin' }
  | { tab: 'diff'; diff: TestCaseDiff }
  | { tab: 'history'; history: Page<HistoryItem>; limit: number }
  | { tab: 'identities'; identities: Array<Identity> };

function StatusControl({ tc, pendingStatus }: { tc: TestCase; pendingStatus: Status | undefined }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const confirm = testCaseUrls(tc.projectId, tc.id).statusConfirm;
  return (
    <form method="get" action={confirm} className="status-select-form" data-testid="status-select-form">
      <label htmlFor="select-status" className="visually-hidden">
        ステータス
      </label>
      {/* Uncontrolled, re-created when the shown state changes (a cancelled choice resets). */}
      <select
        key={`${tc.status}:${tc.version}:${pendingStatus ?? ''}`}
        id="select-status"
        name="to"
        data-testid="select-status"
        defaultValue={pendingStatus ?? tc.status}
        ref={replayEarlyChange}
        onChange={(e) => {
          const to = e.currentTarget.value;
          if (to === (pendingStatus ?? tc.status)) {
            return;
          }
          if (to !== tc.status) {
            void router.visit(`${confirm}?to=${to}`);
          } else if (pendingStatus) {
            void router.visit(testCaseUrls(tc.projectId, tc.id).detail);
          }
        }}
      >
        {STATUSES.filter((s) => canTransition(tc.status, s)).map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <button type="submit" className="btn btn-secondary status-select-submit" hidden={hydrated}>
        変更
      </button>
    </form>
  );
}

function DetailHeader({ tc, pendingStatus }: { tc: TestCase; pendingStatus: Status | undefined }) {
  const canWrite = useCapabilities().allows('testcase.write');
  const urls = testCaseUrls(tc.projectId, tc.id);
  return (
    <div className="testcase-header">
      <Link href={projectUrls(tc.projectId).testcases} data-testid="link-back-to-list">
        ← テストケース一覧
      </Link>
      <h1 data-testid="testcase-title">{tc.title}</h1>
      <div className="testcase-status-row">
        {canWrite ? (
          <StatusControl tc={tc} pendingStatus={pendingStatus} />
        ) : (
          <span className="badge" data-testid="select-status">
            {tc.status}
          </span>
        )}
        <span data-testid="display-ownership">{tc.ownership === 'machine' ? '👻 machine' : '👤 human'}</span>
        {tc.drift && (
          <span className="badge badge-drift" data-testid="badge-drift">
            ⚡ drift
          </span>
        )}
        {tc.isStale && (
          <span className="badge badge-stale" data-testid="badge-stale">
            🔺 {tc.mirrorOrigin ?? 'stale'}
          </span>
        )}
      </div>
      {canWrite && (
        <div className="testcase-actions">
          {tc.status !== 'archived' && (
            <Link href={urls.edit} className="btn btn-secondary" data-testid="btn-edit">
              編集
            </Link>
          )}
          {tc.status !== 'archived' && (
            <Link href={`${urls.statusConfirm}?to=archived`} className="btn btn-secondary" data-testid="btn-archive">
              アーカイブ
            </Link>
          )}
          {tc.status === 'archived' && (
            <Link href={`${urls.statusConfirm}?to=draft`} className="btn btn-primary" data-testid="btn-restore">
              復帰
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

function TabBar({ tc, active }: { tc: TestCase; active: TabName | null }) {
  const urls = testCaseUrls(tc.projectId, tc.id);
  return (
    <nav className="tab-bar" data-testid="tab-bar" aria-label="表示切替">
      {TABS.map((tab) => (
        <Link
          key={tab}
          href={tab === 'basic-info' ? urls.detail : urls.tab(tab)}
          className={`tab${active === tab ? ' tab-active' : ''}`}
          aria-current={active === tab ? 'page' : undefined}
          data-testid={`tab-${tab}`}
        >
          {TAB_LABEL[tab]}
          {tab === 'diff' && tc.drift && (
            <span className="tab-dot" aria-label="drift あり">
              {' '}
              ●
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

/** Header, breadcrumb, tab bar and panel of every `/testcases/:id/**` page. */
export function DetailShell(props: {
  project: FrameProject;
  tc: TestCase;
  activeTab: TabName | null;
  pendingStatus?: Status | undefined;
  children: ReactNode;
  dialog?: ReactNode;
}) {
  const { project, tc } = props;
  const list = projectUrls(project.id).testcases;
  return (
    <PageFrame
      project={project}
      breadcrumb={[
        { label: 'プロジェクト', href: '/projects' },
        { label: project.name, href: list },
        { label: 'テストケース', href: list },
        { label: tc.title },
      ]}
    >
      <DetailHeader tc={tc} pendingStatus={props.pendingStatus} />
      <TabBar tc={tc} active={props.activeTab} />
      <div id="tab-panel" data-testid="tab-panel">
        {props.children}
      </div>
      {props.dialog}
    </PageFrame>
  );
}

function ParametersDisplay({
  parameters,
  testId,
  rowPrefix,
}: {
  parameters: Array<ParamRow> | null;
  testId: string;
  rowPrefix?: string;
}) {
  if (!parameters || parameters.length === 0) {
    return <p data-testid={testId}>パラメータ: なし</p>;
  }
  return (
    <div className="table-scroll">
      <table data-testid={testId}>
        <thead>
          <tr>
            <th>name</th>
            <th>inputs</th>
            <th>expected</th>
          </tr>
        </thead>
        <tbody>
          {parameters.map((row, i) => (
            <tr key={i} data-testid={rowPrefix ? `${rowPrefix}-${i}` : undefined}>
              <td className="cell-wrap">{row.name ?? ''}</td>
              <td className="cell-wrap cell-code">{valueText(row.inputs)}</td>
              <td className="cell-wrap cell-code">{valueText(row.expected)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function sourceRefText(ref: JsonObject): string {
  const file = typeof ref.file === 'string' ? ref.file : typeof ref.path === 'string' ? ref.path : null;
  if (file) {
    return ref.line !== undefined ? `${file}:${String(ref.line)}` : file;
  }
  return JSON.stringify(ref);
}

export function BasicInfoView({ tc }: { tc: TestCase }) {
  const tags = tagsOf(tc.metadata);
  return (
    <div data-testid="testcase-basic-info" className="basic-info">
      <div className="field">
        <span className="field-label">対象:</span>{' '}
        <span className="cell-wrap" data-testid="display-target">
          {tc.target ?? '—'}
        </span>
      </div>
      <div className="field">
        <span className="field-label">カテゴリ:</span>{' '}
        <span className="badge" data-testid="display-category">
          {CATEGORY_LABEL[tc.category]}
        </span>
      </div>
      <div className="field">
        <h2 className="field-heading">Given</h2>
        <p className="multiline" data-testid="display-given">
          {tc.given}
        </p>
      </div>
      <div className="field">
        <h2 className="field-heading">When</h2>
        <p className="multiline" data-testid="display-when">
          {tc.when}
        </p>
      </div>
      <div className="field">
        <h2 className="field-heading">Then</h2>
        <p className="multiline" data-testid="display-then">
          {tc.then}
        </p>
      </div>
      <div className="field">
        <h2 className="field-heading">パラメータ</h2>
        <ParametersDisplay parameters={tc.parameters} testId="display-parameters" rowPrefix="param-display-row" />
      </div>
      <div className="field" data-testid="display-metadata">
        <h2 className="field-heading">メタデータ</h2>
        <p>
          タグ:{' '}
          {tags.length === 0
            ? 'なし'
            : tags.map((t) => (
                <span key={t} className="badge" data-testid={`display-tag-${t}`}>
                  {t}
                </span>
              ))}
        </p>
      </div>
      <p>
        <span className="field-label">作成元:</span> <span data-testid="display-origin">{tc.createdOrigin}</span>
      </p>
      {tc.confidence !== null && <p data-testid="display-confidence">信頼度: {tc.confidence}</p>}
      {tc.sourceRef && (
        <p className="cell-wrap" data-testid="display-source-ref">
          ソース参照: {sourceRefText(tc.sourceRef)}
        </p>
      )}
      <p data-testid="display-created-at">作成日時: {formatDateTime(tc.createdAt)}</p>
      <p data-testid="display-updated-at">更新日時: {formatDateTime(tc.updatedAt)}</p>
      <p data-testid="display-version">バージョン: {tc.version}</p>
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
  // B-15: the on-screen Examples use the same columns as the copied text.
  const examples = lines.isOutline && tc.parameters ? buildExamplesTable(tc.parameters) : null;
  return (
    <div data-testid="gherkin-tab-content">
      <div className="gherkin-content" data-testid="gherkin-content" data-raw={JSON.stringify(raw)}>
        <div data-testid="gherkin-feature">{lines.feature}</div>
        <div data-testid={lines.isOutline ? 'gherkin-scenario-outline' : 'gherkin-scenario'}>{lines.scenario}</div>
        <div data-testid="gherkin-given">{lines.given}</div>
        <div data-testid="gherkin-when">{lines.when}</div>
        <div data-testid="gherkin-then">{lines.then}</div>
        {examples && (
          <>
            <div className="gherkin-examples-label">{'    Examples:'}</div>
            <div className="table-scroll">
              <table data-testid="gherkin-examples">
                <thead>
                  <tr>
                    {examples.header.map((h, i) => (
                      <th key={i}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {examples.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, i) => (
                        <td key={i}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <div className="gherkin-actions">
        <CopyButton text={raw} testId="btn-copy-gherkin" label="クリップボードにコピー" />
      </div>
    </div>
  );
}

const DIFF_FIELDS = [
  ['given', 'Given'],
  ['when', 'When'],
  ['then', 'Then'],
  ['parameters', 'Parameters'],
] as const;

function DiffTab({ tc, diff }: { tc: TestCase; diff: TestCaseDiff }) {
  const canWrite = useCapabilities().allows('testcase.write');
  if (!diff.hasDrift) {
    const c = diff.canonical;
    return (
      <div data-testid="diff-tab-content">
        <p data-testid="diff-no-drift">現在 drift は発生していません。canonical のみ表示します。</p>
        <p className="multiline" data-testid="canonical-given">
          {c.given}
        </p>
        <p className="multiline" data-testid="canonical-when">
          {c.when}
        </p>
        <p className="multiline" data-testid="canonical-then">
          {c.then}
        </p>
        <ParametersDisplay parameters={c.parameters} testId="canonical-parameters" />
      </div>
    );
  }
  const changes = diff.latest?.diff ?? {};
  return (
    <div data-testid="diff-tab-content">
      <p data-testid="diff-header">canonical(現在の仕様) ←→ 最新の観測</p>
      <p data-testid="diff-origin">{diff.latest?.origin ?? '—'}</p>
      <p data-testid="diff-observed-at">{diff.latest ? formatDateTime(diff.latest.observedAt) : '—'}</p>
      {DIFF_FIELDS.map(([field, label]) => {
        const change = changes[field];
        return (
          <div key={field} className="diff-section" data-testid={`diff-section-${field}`}>
            <h2 className="field-heading">{label}</h2>
            {change ? (
              <>
                <div className="diff-row diff-remove" data-testid="diff-line-removed">
                  - {valueText(change.before)}
                </div>
                <div className="diff-row diff-add" data-testid="diff-line-added">
                  + {valueText(change.after)}
                </div>
              </>
            ) : (
              <div className="diff-row diff-unchanged" data-testid="diff-no-change">
                (変更なし)
              </div>
            )}
          </div>
        );
      })}
      {canWrite && (
        <Link
          href={testCaseUrls(tc.projectId, tc.id).acceptFingerprintConfirm}
          className="btn btn-primary"
          data-testid="btn-accept-fingerprint"
        >
          この観測を正として受け入れる
        </Link>
      )}
    </div>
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

function HistoryEntry({ item }: { item: HistoryItem }) {
  const isToken = item.actor.startsWith('token:');
  const showDelta = item.action !== 'created' && item.action !== 'imported';
  return (
    <li className="history-entry" data-testid="history-entry" data-history-id={item.id}>
      <span data-testid="history-datetime">{formatDateTime(item.createdAt)}</span>{' '}
      <span data-testid="history-actor-icon" aria-hidden="true">
        {isToken ? '🤖' : '👤'}
      </span>{' '}
      <span data-testid="history-actor">{isToken ? `token:${item.actorDisplay}` : item.actorDisplay}</span>{' '}
      <span className="badge" data-testid="history-action">
        {HISTORY_ACTION_LABEL[item.action]}
      </span>
      {item.action === 'imported' && <p data-testid="history-initial-import">(初回取り込み)</p>}
      {showDelta && (
        <div className="history-delta" data-testid="history-delta">
          {Object.entries(item.delta).map(([field, value]) => {
            const change = fieldChange(value);
            return (
              <div key={field} className="history-delta-row">
                <span data-testid="history-delta-field">{field}</span>
                {': '}
                <span className="diff-row diff-remove" data-testid="history-delta-before">
                  {valueText(change.before)}
                </span>
                {' → '}
                <span className="diff-row diff-add" data-testid="history-delta-after">
                  {valueText(change.after)}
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
  const next =
    history.hasMore && history.nextCursor
      ? (`${testCaseUrls(tc.projectId, tc.id).tab('history')}&cursor=${encodeURIComponent(history.nextCursor)}&limit=${limit}` as const)
      : null;
  return (
    <div data-testid="history-tab-content">
      {history.items.length === 0 ? (
        <p data-testid="history-empty">変更履歴はありません。</p>
      ) : (
        <ol className="history-list" data-testid="history-list">
          {history.items.map((item) => (
            <HistoryEntry key={item.id} item={item} />
          ))}
        </ol>
      )}
      {next && <LoadMoreHistory href={next} />}
    </div>
  );
}

function LoadMoreHistory({ href }: { href: `/projects/${string}/testcases/${string}?${string}` }) {
  const { pending } = useLinkStatus(href);
  return (
    <p className="history-more">
      <Link href={href} className="btn btn-secondary" data-testid="btn-load-more-history">
        もっと見る
      </Link>{' '}
      <span data-testid="history-loading" role="status" hidden={!pending}>
        読み込み中…
      </span>
    </p>
  );
}

function IdentityTab({ identities }: { identities: Array<Identity> }) {
  return (
    <div data-testid="identity-tab-content">
      {identities.length === 0 ? (
        <p data-testid="identity-empty">Identity 情報はありません。</p>
      ) : (
        <div className="table-scroll">
          <table data-testid="identity-table">
            <thead>
              <tr>
                <th>origin</th>
                <th>external_ref</th>
                <th>stale</th>
                <th>最終観測</th>
              </tr>
            </thead>
            <tbody>
              {identities.map((row) => (
                <tr key={row.id} data-testid={`identity-row-${row.id}`}>
                  <td data-testid={`identity-origin-${row.id}`}>{row.origin}</td>
                  <td className="cell-wrap" data-testid={`identity-ref-${row.id}`}>
                    {row.externalRef}
                  </td>
                  <td>
                    <span
                      className={row.isStale ? 'badge badge-stale' : 'badge'}
                      data-testid={`identity-stale-${row.id}`}
                    >
                      {row.isStale ? '🔺 stale' : '—'}
                    </span>
                  </td>
                  <td data-testid={`identity-last-seen-${row.id}`}>
                    {row.lastSeenAt ? formatDateTime(row.lastSeenAt) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function TabPanel({ tc, data }: { tc: TestCase; data: TabData }) {
  switch (data.tab) {
    case 'gherkin':
      return <GherkinTab tc={tc} />;
    case 'diff':
      return <DiffTab tc={tc} diff={data.diff} />;
    case 'history':
      return <HistoryTab tc={tc} history={data.history} limit={data.limit} />;
    case 'identities':
      return <IdentityTab identities={data.identities} />;
    default:
      return <BasicInfoView tc={tc} />;
  }
}

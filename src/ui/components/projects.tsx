// S-06 project overview hub (also the backdrop of the S-07 create dialog at /projects/new).
// Reference design: docs/design/juice/c1-hub-b.html (I-06).
import { Link } from '@void/react';
import type { ReactNode } from 'react';
import { ATTENTION_FILTERS, listUrl, withSearch } from '../testcase-list';
import { projectUrls } from '../urls';
import { AttentionLink, Pill } from './badges';
import { EmptyState } from './empty-state';
import { PageFrame, PageHead, useCapabilities } from './frame';
import { ChevronIcon, PlusIcon } from './icons';
import { RelativeTime } from './time';

export interface ProjectHubItem {
  id: string;
  name: string;
  repoUrl: string | null;
  /** Every test case, archived included (the S-08 list's 「全 n 件」). */
  total: number;
  /** Every draft (the S-08 要レビュー link, `status=draft`). */
  review: number;
  /** The machine-owned drafts among them (うち自動取り込み). */
  reviewMachine: number;
  /** Not archived (the S-08 drift / stale links carry `archived=false`). */
  drift: number;
  stale: number;
  /** Approved and no longer observed (the S-08 観測なし link, `unobserved=true`; never also stale). */
  unobserved: number;
  lastSync: { at: number; origin: string } | null;
}

/** The count columns of the table (観測なし rides in the stale cell). */
const HUB_COLUMNS = ['review', 'drift', 'stale'] as const;
type HubColumn = (typeof HUB_COLUMNS)[number];

/** The metrics a summary chip narrows the hub to (`?metric=`). */
export const HUB_METRICS = [...HUB_COLUMNS, 'unobserved'] as const;
export type HubMetric = (typeof HUB_METRICS)[number];

type AttentionCounts = Pick<ProjectHubItem, HubMetric>;

/** The GET view of the hub: `?attention=1` (要対応のみ) and `?metric=` (one summary chip). */
export interface HubView {
  attention: boolean;
  metric: HubMetric | null;
}

export interface ProjectHubProps {
  /** The rows of the view, most attention (要レビュー + drift + stale) first, then by name. */
  projects: ReadonlyArray<ProjectHubItem>;
  /** Over every project of the organization (not only the visible ones). */
  summary: {
    projects: number;
    /** Projects that need attention (a project count, not a test case count). */
    attention: number;
    review: number;
    reviewMachine: number;
    drift: number;
    stale: number;
    unobserved: number;
    total: number;
  };
  view: HubView;
  now: number;
}

export const metricCount = (p: AttentionCounts, metric: HubMetric): number => p[metric];

/** 要レビュー + drift + stale + 観測なし: the volume the hub orders by, and whether a project needs attention. */
export const attentionVolume = (p: AttentionCounts) => p.review + p.drift + p.stale + p.unobserved;

export const needsAttention = (p: AttentionCounts) => attentionVolume(p) > 0;

/** The machine-owned part of a 要レビュー count, as the count's tooltip. */
const reviewBreakdown = (review: number, machine: number) =>
  review > 0 ? `うち自動取り込み ${machine} 件` : undefined;

type ProjectUrls = ReturnType<typeof projectUrls>;

const METRIC_LABEL: Record<HubMetric, string> = {
  review: '要レビュー',
  drift: 'drift',
  stale: 'stale',
  unobserved: '観測なし（承認済み）',
};

const UNOBSERVED_TITLE = '承認済みで、どのエージェントの観測にも現れなくなったテストケース';

/** The hub URL of a view (only non-default parameters). */
function hubUrl(view: HubView) {
  const params = new URLSearchParams();
  if (view.attention) {
    params.set('attention', '1');
  }
  if (view.metric) {
    params.set('metric', view.metric);
  }
  return withSearch('/projects', params);
}

/**
 * A repository URL shown without its scheme (and trailing `/` or `.git`). The hidden parts stay in the
 * text for assistive technology and copy, so the link text is still the whole URL.
 */
function splitRepoUrl(url: string): { prefix: string; shown: string; suffix: string } {
  const prefix = /^[a-z][a-z0-9+.-]*:\/\//i.exec(url)?.[0] ?? '';
  const rest = url.slice(prefix.length);
  const suffix = /(\.git)?\/*$/.exec(rest)?.[0] ?? '';
  const shown = rest.slice(0, rest.length - suffix.length);
  return shown === '' ? { prefix: '', shown: url, suffix: '' } : { prefix, shown, suffix };
}

export function ProjectsPage({ hub, children }: { hub: ProjectHubProps; children?: ReactNode }) {
  const canCreate = useCapabilities().allows('project.write');
  const { summary } = hub;
  const head = (
    <PageHead
      title="プロジェクト"
      titleTestId="page-title"
      meta={
        summary.projects > 0
          ? `全 ${summary.projects} プロジェクト・要対応のプロジェクト ${summary.attention}`
          : undefined
      }
      actions={
        canCreate && (
          <Link href="/projects/new" className="btn btn-primary" data-testid="project-create-button">
            <PlusIcon />
            新規プロジェクト
          </Link>
        )
      }
    />
  );
  return (
    <PageFrame head={head}>
      {summary.projects === 0 ? (
        <NoProjects canCreate={canCreate} />
      ) : (
        <>
          <HubSummary hub={hub} />
          {hub.projects.length === 0 ? (
            <EmptyState
              testId="project-filter-empty"
              title="条件に一致するプロジェクトがありません"
              description="選択した絞り込み条件に該当するプロジェクトは現在ありません。"
              actions={
                <Link href="/projects" className="btn btn-secondary" data-testid="project-filter-clear">
                  絞り込みを解除
                </Link>
              }
            />
          ) : (
            <>
              <ProjectTable projects={hub.projects} now={hub.now} />
              <div className="hub-foot" data-testid="project-table-foot">
                <span>{hub.projects.length} プロジェクトを表示中</span>
                <span>要対応の多い順に表示しています</span>
              </div>
            </>
          )}
        </>
      )}
      {children}
    </PageFrame>
  );
}

/** Totals over every project as chips that narrow the hub to projects with that metric, and the scope toggle. */
function HubSummary({ hub }: { hub: ProjectHubProps }) {
  const { summary, view } = hub;
  // 観測なし only once some project has it (most never do).
  const metrics = HUB_METRICS.filter((m) => m !== 'unobserved' || summary.unobserved > 0 || view.metric === m);
  return (
    <section className="hub-summary" aria-label="全体の要対応サマリー" data-testid="project-summary">
      <div className="hub-summary-left">
        <div className="hub-stats">
          {metrics.map((m) => {
            const current = view.metric === m;
            return (
              <AttentionLink
                key={m}
                kind={m === 'unobserved' ? 'stale' : m}
                label={METRIC_LABEL[m]}
                count={summary[m]}
                href={hubUrl({ ...view, metric: current ? null : m })}
                current={current}
                title={
                  m === 'review'
                    ? reviewBreakdown(summary.review, summary.reviewMachine)
                    : m === 'unobserved'
                      ? UNOBSERVED_TITLE
                      : undefined
                }
                testId={`project-summary-${m}`}
              />
            );
          })}
        </div>
        <span className="hub-sep" aria-hidden="true" />
        <span className="hub-note" data-testid="project-summary-total">
          テストケース合計 {summary.total} 件
        </span>
      </div>
      <nav className="hub-scope" aria-label="表示の絞り込み">
        <Link
          href={hubUrl({ ...view, attention: false })}
          className="hub-scope-link"
          data-testid="project-scope-all"
          aria-current={view.attention ? undefined : 'true'}
        >
          すべて
        </Link>
        <Link
          href={hubUrl({ ...view, attention: true })}
          className="hub-scope-link"
          data-testid="project-scope-attention"
          aria-current={view.attention ? 'true' : undefined}
        >
          要対応のみ
        </Link>
      </nav>
    </section>
  );
}

function ProjectTable({ projects, now }: { projects: ReadonlyArray<ProjectHubItem>; now: number }) {
  const canIssueToken = useCapabilities().allows('token.manage');
  return (
    <div className="hub-table-wrap">
      <table className="hub-table" data-testid="project-table">
        <caption className="visually-hidden">プロジェクトごとの要対応件数と最終同期</caption>
        <thead>
          <tr>
            <th scope="col" className="col-project" data-testid="project-table-header-name">
              プロジェクト
            </th>
            <th scope="col" className="col-total col-num" data-testid="project-table-header-count">
              テストケース
            </th>
            {HUB_COLUMNS.map((m) => (
              <th key={m} scope="col" className={`col-${m} col-num`}>
                {METRIC_LABEL[m]}
              </th>
            ))}
            <th scope="col" className="col-sync">
              最終同期
            </th>
          </tr>
        </thead>
        <tbody>
          {projects.map((p) => (
            <ProjectRow key={p.id} project={p} now={now} canIssueToken={canIssueToken} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProjectRow(props: { project: ProjectHubItem; now: number; canIssueToken: boolean }) {
  const { project: p, now } = props;
  const urls = projectUrls(p.id);
  const quiet = !needsAttention(p);
  return (
    // `id`: the fragment the create action lands on (`/projects?flash=project_created#project-<id>`, I-44):
    // the browser scrolls the new row into view and projects.css marks it (`:target`).
    <tr id={`project-${p.id}`} className={quiet ? 'is-quiet' : undefined} data-testid={`project-row-${p.id}`}>
      <td className="td-project">
        <div className="project-block">
          <div className="project-name-row">
            <Link href={urls.testcases} className="project-link" title={p.name} data-testid={`project-name-${p.id}`}>
              {p.name}
            </Link>
            {p.total === 0 && <Onboarding id={p.id} urls={urls} canIssueToken={props.canIssueToken} />}
          </div>
          <RepoLink id={p.id} url={p.repoUrl} />
        </div>
      </td>
      <td className="td-total num-cell" data-label="テストケース">
        <Link href={urls.testcases} className="total-link">
          <span data-testid={`project-testcase-count-${p.id}`}>{p.total}</span> 件
        </Link>
      </td>
      {HUB_COLUMNS.map((m: HubColumn) => (
        <td key={m} className={`td-${m} num-cell`} data-label={METRIC_LABEL[m]}>
          <AttentionLink
            size="cell"
            kind={m}
            label={METRIC_LABEL[m]}
            count={metricCount(p, m)}
            href={listUrl(p.id, { filters: ATTENTION_FILTERS[m] })}
            title={m === 'review' ? reviewBreakdown(p.review, p.reviewMachine) : undefined}
            testId={`project-${m}-count-${p.id}`}
          />
          {/* 観測なし (I-38): its own link, exactly the rows of the S-08 `unobserved=true` list. A stale-toned
           * pill like the counts, so its target is 24px high (I-42, WCAG 2.5.8). */}
          {m === 'stale' && p.unobserved > 0 && (
            <Link
              href={listUrl(p.id, { filters: ATTENTION_FILTERS.unobserved })}
              className="attention-link attention-link-cell is-stale hub-unobserved"
              title={UNOBSERVED_TITLE}
              data-testid={`project-unobserved-count-${p.id}`}
            >
              観測なし <span className="hub-unobserved-count">{p.unobserved}</span>
            </Link>
          )}
        </td>
      ))}
      <td className="td-sync sync-cell" data-label="最終同期">
        <div className="sync-stack" data-testid={`project-last-sync-${p.id}`}>
          {p.lastSync ? (
            <>
              <RelativeTime className="sync-time" at={p.lastSync.at} now={now} />
              <Pill tone={quiet ? 'neutral' : 'agent'}>{p.lastSync.origin}</Pill>
            </>
          ) : (
            <span className="sync-time is-unsynced">未同期</span>
          )}
        </div>
      </td>
    </tr>
  );
}

function RepoLink({ id, url }: { id: string; url: string | null }) {
  if (!url) {
    return (
      <span className="repo-url" data-testid={`project-repo-${id}`}>
        リポジトリ未設定
      </span>
    );
  }
  const { prefix, shown, suffix } = splitRepoUrl(url);
  // `title`: the whole URL, for when a narrow column cuts the text off with an ellipsis.
  return (
    <a href={url} target="_blank" rel="noreferrer" className="repo-url" title={url} data-testid={`project-repo-${id}`}>
      {prefix && <span className="visually-hidden">{prefix}</span>}
      {shown}
      {suffix && <span className="visually-hidden">{suffix}</span>}
    </a>
  );
}

/**
 * 「はじめかた」 of a project without test cases, folded to one quiet line beside its name (I-32): a link to the project's
 * own empty list, which walks through the three steps (token → sync → review) with the real request.
 * Repeating the full steps on every empty project made the hub long and samey (c2-design #8). Users who
 * may issue tokens also get the first step itself (I-37: issuing a token is 4 clicks from the hub again).
 */
function Onboarding({ id, urls, canIssueToken }: { id: string; urls: ProjectUrls; canIssueToken: boolean }) {
  return (
    <span className="onboarding-links">
      {canIssueToken && (
        <Link href={urls.newToken} className="onboarding-link" data-testid={`project-onboarding-token-${id}`}>
          トークンを発行
          <ChevronIcon dir="next" />
        </Link>
      )}
      <Link href={urls.testcases} className="onboarding-link" data-testid={`project-onboarding-${id}`}>
        はじめかた
        <span className="visually-hidden">（トークン発行 → 同期 → レビュー）</span>
        <ChevronIcon dir="next" />
      </Link>
    </span>
  );
}

const FIRST_STEPS = [
  {
    title: 'API トークンを発行',
    text: 'プロジェクト作成後、「API トークン」タブからエージェント用のトークンを発行します。',
  },
  {
    title: 'エージェントで同期',
    text: 'CI やローカルからエージェントを実行し、観測したテストケースを下書きとして同期します。',
  },
  {
    title: '下書きをレビュー',
    text: '要レビュー・drift・stale を一覧から確認し、承認またはアーカイブします。',
  },
];

function NoProjects({ canCreate }: { canCreate: boolean }) {
  return (
    <EmptyState
      className="hub-empty"
      testId="project-empty-state"
      title="プロジェクトがまだありません"
      description={
        canCreate
          ? '最初のプロジェクトを作成し、テストエージェントからテストケースを同期してレビューを始めましょう。'
          : '管理者がプロジェクトを作成すると、ここに表示されます。'
      }
      actions={
        canCreate && (
          <Link href="/projects/new" className="btn btn-primary" data-testid="project-empty-create">
            <PlusIcon />
            新規プロジェクトを作成
          </Link>
        )
      }
    >
      {canCreate && (
        <div className="onboarding-card">
          <h3 className="onboarding-card-title" id="first-steps-title">
            はじめかた（3 ステップ）
          </h3>
          <ol className="onboarding-grid" aria-labelledby="first-steps-title">
            {FIRST_STEPS.map((s, i) => (
              <li key={s.title}>
                <span className="onboarding-step-head">
                  <span className="step-num">{i + 1}</span>
                  <span>{s.title}</span>
                </span>
                <span className="onboarding-step-desc">{s.text}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </EmptyState>
  );
}

// S-16 API token list (also the backdrop of the S-17 issue / result / revoke dialogs).
import { Link } from '@void/react';
import type { ReactNode } from 'react';
import { DISPLAY_TIME_ZONE } from '../format';
import { projectUrls } from '../urls';
import { Pill } from './badges';
import { EmptyState } from './empty-state';
import type { FrameProject } from './frame';
import { PlusIcon } from './icons';
import { PageFrame } from './frame';
import { DateTime } from './time';

export interface TokenListItem {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
  revoked: boolean;
}

function TokenTable(props: {
  projectId: string;
  tokens: ReadonlyArray<TokenListItem>;
  testId: string;
  caption: string;
}) {
  const urls = projectUrls(props.projectId);
  return (
    <div className="table-scroll">
      <table className="data-table account-table token-table" data-testid={props.testId}>
        <caption className="visually-hidden">{props.caption}</caption>
        {/* Fixed column widths so the active and revoked tables line up. */}
        <colgroup>
          <col />
          <col className="col-token-date" />
          <col className="col-token-date" />
          <col className="col-token-status" />
          <col className="col-token-actions" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">名前</th>
            <th scope="col">作成日時 ({DISPLAY_TIME_ZONE})</th>
            <th scope="col">最終使用 ({DISPLAY_TIME_ZONE})</th>
            <th scope="col">状態</th>
            <th scope="col" className="col-end">
              <span className="visually-hidden">操作</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.tokens.map((t) => (
            <tr key={t.id} data-testid={`token-row-${t.id}`}>
              <td className="cell-primary" data-testid={`token-name-${t.id}`}>
                {t.name}
              </td>
              <td
                className="cell-date"
                data-label={`作成日時 (${DISPLAY_TIME_ZONE})`}
                data-testid={`token-created-at-${t.id}`}
              >
                <DateTime at={t.createdAt} />
              </td>
              <td
                className="cell-date"
                data-label={`最終使用 (${DISPLAY_TIME_ZONE})`}
                data-testid={`token-last-used-${t.id}`}
              >
                {t.lastUsedAt !== null ? <DateTime at={t.lastUsedAt} /> : <span className="muted">未使用</span>}
              </td>
              <td data-label="状態" data-testid={`token-status-${t.id}`}>
                {t.revoked ? <Pill tone="neutral">失効済み</Pill> : <Pill tone="success">有効</Pill>}
              </td>
              <td className="col-end cell-actions" data-testid={`token-actions-${t.id}`}>
                {!t.revoked && (
                  <Link
                    href={urls.revokeConfirm(t.id)}
                    className="btn btn-secondary"
                    data-testid={`token-revoke-button-${t.id}`}
                    aria-label={`トークン「${t.name}」を失効`}
                  >
                    失効
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TokensPage(props: {
  project: FrameProject;
  tokens: ReadonlyArray<TokenListItem>;
  children?: ReactNode;
}) {
  const urls = projectUrls(props.project.id);
  // Active tokens first; revoked ones are history, folded away below (no JavaScript needed).
  const active = props.tokens.filter((t) => !t.revoked);
  const revoked = props.tokens.filter((t) => t.revoked);
  return (
    <PageFrame
      project={props.project}
      projectActions={
        <Link href={urls.newToken} className="btn btn-primary" data-testid="token-issue-button">
          <PlusIcon />
          新規トークン
        </Link>
      }
    >
      <section className="account-list" aria-labelledby="token-list-title">
        <div className="account-list-head">
          <div className="page-title-row">
            {/* The sub-navigation right above already says API トークン: the heading is for the outline
                only (as the detail's tab headings; c2-design #8). */}
            <h2 id="token-list-title" data-testid="token-list-title" className="visually-hidden">
              API トークン
            </h2>
            {props.tokens.length > 0 && (
              <span className="page-title-meta">
                有効 {active.length} / 全 {props.tokens.length} 件
              </span>
            )}
          </div>
          <p className="hint" data-testid="token-list-note">
            ※ トークンの平文は発行時に1回だけ表示されます
          </p>
        </div>
        {props.tokens.length === 0 ? (
          <EmptyState
            testId="token-list-empty"
            headingLevel={3}
            title="API トークンはまだありません"
            description="衛星サービス（Discovery など）がこのプロジェクトの API を呼ぶには、トークンを発行してください。"
            actions={
              <Link href={urls.newToken} className="btn btn-secondary">
                <PlusIcon />
                新規トークン
              </Link>
            }
          />
        ) : (
          <>
            {active.length > 0 ? (
              <TokenTable projectId={props.project.id} tokens={active} testId="token-table" caption="有効なトークン" />
            ) : (
              <p className="hint token-none-active">有効なトークンはありません。</p>
            )}
            {revoked.length > 0 && (
              <details className="token-revoked" data-testid="token-revoked-group">
                <summary className="btn btn-secondary" data-testid="token-revoked-toggle">
                  失効済み（{revoked.length}）
                </summary>
                <TokenTable
                  projectId={props.project.id}
                  tokens={revoked}
                  testId="token-revoked-table"
                  caption="失効済みのトークン"
                />
              </details>
            )}
          </>
        )}
      </section>
      {props.children}
    </PageFrame>
  );
}

// S-16 API token list (also the backdrop of the S-17 issue / result / revoke dialogs).
import { Link } from '@void/react';
import type { ReactNode } from 'react';
import { formatDateTime } from '../format';
import { projectUrls } from '../urls';
import type { FrameProject } from './frame';
import { PageFrame } from './frame';

export interface TokenListItem {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
  revoked: boolean;
}

export function TokensPage(props: {
  project: FrameProject;
  tokens: ReadonlyArray<TokenListItem>;
  children?: ReactNode;
}) {
  const urls = projectUrls(props.project.id);
  return (
    <PageFrame project={props.project}>
      <div className="page-header">
        <h1 data-testid="token-list-title">API トークン</h1>
        <Link href={urls.newToken} className="btn btn-primary" data-testid="token-issue-button">
          + 発行
        </Link>
      </div>
      {props.tokens.length === 0 ? (
        <div className="empty-state" data-testid="token-list-empty">
          <p>APIトークンがありません。「発行」ボタンからトークンを作成してください</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table data-testid="token-table">
            <thead>
              <tr>
                <th>名前</th>
                <th>作成日</th>
                <th>最終使用</th>
                <th>状態</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {props.tokens.map((t) => (
                <tr key={t.id} data-testid={`token-row-${t.id}`}>
                  <td className="cell-wrap" data-testid={`token-name-${t.id}`}>
                    {t.name}
                  </td>
                  <td data-testid={`token-created-at-${t.id}`}>{formatDateTime(t.createdAt)}</td>
                  <td data-testid={`token-last-used-${t.id}`}>
                    {t.lastUsedAt !== null ? formatDateTime(t.lastUsedAt) : '未使用'}
                  </td>
                  <td data-testid={`token-status-${t.id}`}>
                    <span className={`badge ${t.revoked ? 'badge-token-revoked' : 'badge-token-active'}`}>
                      {t.revoked ? '失効済み' : '有効'}
                    </span>
                  </td>
                  <td data-testid={`token-actions-${t.id}`}>
                    {!t.revoked && (
                      <Link
                        href={urls.revokeConfirm(t.id)}
                        className="btn btn-secondary"
                        data-testid={`token-revoke-button-${t.id}`}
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
      )}
      <p className="hint" data-testid="token-list-note">
        ※ トークンの平文は発行時に1回だけ表示されます
      </p>
      {props.children}
    </PageFrame>
  );
}

// S-18 user list (also the backdrop of the S-19 create / edit dialogs).
import { Link } from '@void/react';
import type { ReactNode } from 'react';
import type { Role } from '../../schemas/enums';
import { ROLE_LABEL, formatDateTime } from '../format';
import { userEditUrl } from '../urls';
import { PageFrame, useCapabilities } from './frame';

export interface UserListItem {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  lastLoginAt: number | null;
}

export function UsersPage({ users, children }: { users: ReadonlyArray<UserListItem>; children?: ReactNode }) {
  const { userId } = useCapabilities();
  return (
    <PageFrame>
      <div className="page-header">
        <h1 data-testid="user-list-title">ユーザー管理</h1>
        <Link href="/admin/users/new" className="btn btn-primary" data-testid="user-add-button">
          + 追加
        </Link>
      </div>
      {users.length === 0 ? (
        <div className="empty-state" data-testid="user-list-empty">
          <p>ユーザーがいません</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table data-testid="user-table">
            <thead>
              <tr>
                <th>表示名</th>
                <th>メール</th>
                <th>ロール</th>
                <th>最終ログイン</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isCurrent = u.id === userId;
                return (
                  <tr
                    key={u.id}
                    data-testid={`user-row-${u.id}`}
                    className={isCurrent ? 'user-row-current' : undefined}
                  >
                    <td>
                      <Link href={userEditUrl(u.id)} data-testid={`user-display-name-${u.id}`}>
                        {u.displayName}
                      </Link>
                      {isCurrent && (
                        <span className="user-row-current-label" data-testid="user-row-current">
                          あなた
                        </span>
                      )}
                    </td>
                    <td className="cell-wrap" data-testid={`user-email-${u.id}`}>
                      {u.email}
                    </td>
                    <td data-testid={`user-role-${u.id}`}>
                      <span className={`badge badge-role-${u.role}`}>{ROLE_LABEL[u.role]}</span>
                    </td>
                    <td data-testid={`user-last-login-${u.id}`}>
                      {u.lastLoginAt !== null ? formatDateTime(u.lastLoginAt) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {children}
    </PageFrame>
  );
}

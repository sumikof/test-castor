// S-18 user list (also the backdrop of the S-19 create / edit dialogs).
import { Link } from '@void/react';
import type { ReactNode } from 'react';
import { ROLES } from '../../schemas/enums';
import type { Role } from '../../schemas/enums';
import { DISPLAY_TIME_ZONE, ROLE_LABEL } from '../format';
import { userEditUrl } from '../urls';
import { Pill } from './badges';
import { EmptyState } from './empty-state';
import { PlusIcon } from './icons';
import { PageFrame, PageHead, useCapabilities } from './frame';
import { DateTime } from './time';

export interface UserListItem {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  lastLoginAt: number | null;
}

/** Role select options: the value is the enum (API contract), the text adds the Japanese label used everywhere else. */
export const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: `${ROLE_LABEL[r]}（${r}）` }));

export function UsersPage({ users, children }: { users: ReadonlyArray<UserListItem>; children?: ReactNode }) {
  const { userId } = useCapabilities();
  return (
    <PageFrame
      head={
        <PageHead
          title="ユーザー管理"
          titleTestId="user-list-title"
          meta={users.length > 0 ? `${users.length} 人` : undefined}
          description="組織のメンバーとロール（管理者・編集者・閲覧者）を管理します。"
          actions={
            <Link href="/admin/users/new" className="btn btn-primary" data-testid="user-add-button">
              <PlusIcon />
              新規ユーザー
            </Link>
          }
        />
      }
    >
      <section className="account-list" aria-labelledby="user-list-heading">
        <h2 id="user-list-heading" className="visually-hidden">
          ユーザー一覧
        </h2>
        {users.length === 0 ? (
          <EmptyState
            testId="user-list-empty"
            headingLevel={3}
            title="ユーザーがいません"
            description="メンバーを追加すると、ここに表示されます。"
          />
        ) : (
          <div className="table-scroll">
            <table className="data-table account-table" data-testid="user-table">
              <thead>
                <tr>
                  <th scope="col">表示名</th>
                  <th scope="col">メールアドレス</th>
                  <th scope="col">ロール</th>
                  <th scope="col">最終ログイン ({DISPLAY_TIME_ZONE})</th>
                  <th scope="col" className="col-end">
                    <span className="visually-hidden">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isCurrent = u.id === userId;
                  return (
                    <tr key={u.id} data-testid={`user-row-${u.id}`}>
                      <td className="cell-primary">
                        <span className="user-name">
                          <Link href={userEditUrl(u.id)} data-testid={`user-display-name-${u.id}`}>
                            {u.displayName}
                          </Link>
                          {isCurrent && (
                            <span className="pill pill-neutral" data-testid="user-row-current">
                              あなた
                            </span>
                          )}
                        </span>
                      </td>
                      <td data-label="メール" data-testid={`user-email-${u.id}`}>
                        {u.email}
                      </td>
                      <td data-label="ロール" data-testid={`user-role-${u.id}`}>
                        <Pill tone="neutral">{ROLE_LABEL[u.role]}</Pill>
                      </td>
                      <td
                        className="cell-date"
                        data-label={`最終ログイン (${DISPLAY_TIME_ZONE})`}
                        data-testid={`user-last-login-${u.id}`}
                      >
                        {u.lastLoginAt !== null ? <DateTime at={u.lastLoginAt} /> : '—'}
                      </td>
                      <td className="col-end cell-actions">
                        {/* Visible edit affordance (the name link goes to the same dialog). */}
                        <Link
                          href={userEditUrl(u.id)}
                          className="btn btn-secondary"
                          data-testid={`user-edit-button-${u.id}`}
                        >
                          編集<span className="visually-hidden">（{u.displayName}）</span>
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {children}
    </PageFrame>
  );
}

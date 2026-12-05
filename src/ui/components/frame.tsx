// Page chrome: global header, project context header, breadcrumb and toast (feature-inventory §2.0.4).
import { Link, useShared } from '@void/react';
import type { ReactNode } from 'react';
import type { Href } from 'void/routes';
import '../shared';
import { projectUrls } from '../urls';

export function GlobalHeader() {
  const { currentUser } = useShared();
  if (!currentUser) {
    return null;
  }
  return (
    <header className="global-header" data-testid="global-header">
      <div className="global-header-left">
        <Link href="/projects" className="global-header-logo" data-testid="global-header-logo">
          TMS
        </Link>
        <nav className="global-nav" data-testid="global-nav" aria-label="メイン">
          <Link href="/projects" activeMatch="prefix" data-testid="nav-projects">
            プロジェクト
          </Link>
          {currentUser.role === 'admin' && (
            <Link href="/admin/users" activeMatch="prefix" data-testid="nav-admin-users">
              ユーザー管理
            </Link>
          )}
        </nav>
      </div>
      <div className="global-header-right">
        <details className="user-menu" data-testid="user-menu">
          <summary data-testid="user-menu-toggle">{currentUser.displayName}</summary>
          <div className="user-menu-list">
            <Link href="/profile" data-testid="user-menu-profile">
              プロフィール
            </Link>
            <form method="post" action="/logout?logout" data-testid="logout-form">
              <button type="submit" className="link-button" data-testid="user-menu-logout">
                ログアウト
              </button>
            </form>
          </div>
        </details>
      </div>
    </header>
  );
}

export interface FrameProject {
  id: string;
  name: string;
}

function ProjectContextHeader({ project, isAdmin }: { project: FrameProject; isAdmin: boolean }) {
  const urls = projectUrls(project.id);
  return (
    <div className="project-context-header" data-testid="project-context-header">
      <Link href="/projects" data-testid="project-context-back">
        ← プロジェクト一覧
      </Link>
      <span className="project-context-name" data-testid="project-context-name">
        {project.name}
      </span>
      <nav className="project-context-nav" data-testid="project-context-nav" aria-label="プロジェクト">
        <Link href={urls.testcases} activeMatch="prefix" data-testid="nav-testcases">
          テストケース
        </Link>
        {isAdmin && (
          <Link href={urls.tokens} activeMatch="prefix" data-testid="nav-tokens">
            API トークン
          </Link>
        )}
        {/* The only project settings screen is S-16 (legacy points "設定" there as well). */}
        {isAdmin && (
          <Link href={urls.tokens} data-testid="nav-settings">
            設定
          </Link>
        )}
      </nav>
    </div>
  );
}

export interface BreadcrumbItem {
  label: string;
  href?: Href;
}

function Breadcrumb({ items }: { items: ReadonlyArray<BreadcrumbItem> }) {
  return (
    <nav className="breadcrumb" data-testid="breadcrumb" aria-label="パンくずリスト">
      <ol>
        {items.map((item, i) => (
          <li key={i} className="breadcrumb-entry">
            {item.href ? (
              <Link href={item.href} data-testid={`breadcrumb-item-${i}`}>
                {item.label}
              </Link>
            ) : (
              <span data-testid={`breadcrumb-item-${i}`} aria-current="page">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Toast() {
  const { flash } = useShared();
  if (!flash) {
    return null;
  }
  return (
    <div className={`toast toast-${flash.kind}`} data-testid="toast" role="status">
      {flash.text}
    </div>
  );
}

/** Everything between the global header and the page body. */
export function PageFrame(props: {
  project?: FrameProject;
  breadcrumb?: ReadonlyArray<BreadcrumbItem>;
  children: ReactNode;
}) {
  const { currentUser } = useShared();
  return (
    <>
      {props.project && currentUser && (
        <ProjectContextHeader project={props.project} isAdmin={currentUser.role === 'admin'} />
      )}
      {props.breadcrumb && <Breadcrumb items={props.breadcrumb} />}
      <Toast />
      {props.children}
    </>
  );
}

/** "Can this user …?" for rendering only; the loaders and actions enforce the same rule. */
export function useRole() {
  const { currentUser } = useShared();
  const role = currentUser?.role;
  return {
    isAdmin: role === 'admin',
    isEditorUp: role === 'admin' || role === 'editor',
    userId: currentUser?.id,
  };
}

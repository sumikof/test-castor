// Page chrome (DESIGN.md §5): global header, project heading block, breadcrumb, page heading and flash.
import { Link, useRouter, useShared } from '@void/react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Href } from 'void/routes';
import { can } from '../../domain/rbac';
import type { Capability } from '../../domain/rbac';
import { ROLE_LABEL } from '../format';
import '../shared';
import { projectUrls } from '../urls';
import { focusPageHeading } from './focus';
import { useHydrated } from './hydrated';
import { Caret } from './icons';

/** The TMS mark (two chevrons). Decorative: the accessible name comes from the surrounding text. */
const FLOW_STEPS = [
  { label: '観測', tone: 'observe' },
  { label: 'レビュー', tone: 'review' },
  { label: '承認', tone: 'approve' },
] as const;

/**
 * What TMS is, above the sign-in card (login, setup): the product statement and the 観測 → レビュー → 承認
 * flow, each step with its semantic dot (agent / draft / success). docs/design/juice/c2-brand-a.html (I-25).
 */
export function ProductBrief() {
  return (
    <div className="product-brief" data-testid="product-brief">
      <p className="product-tagline">
        <strong>Agentic QA のハブ</strong> — AI
        エージェントがリポジトリのテストやコードを観測し、テストケースの下書きを自動で同期します。
      </p>
      <ol className="flow-strip" aria-label="TMS のワークフロー">
        {FLOW_STEPS.map((s, i) => (
          <li key={s.tone} className="flow-step">
            {i > 0 && (
              <span className="flow-arrow" aria-hidden="true">
                →
              </span>
            )}
            <span className={`flow-pill is-${s.tone}`}>
              <span className="dot" aria-hidden="true" />
              {s.label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Brand mark (docs/design/juice/c5-header-a.html, I-45): corner brackets = the structured test spec,
 * lens + focus node = observation by agents and the reviewer's focus. Brackets use the ink colour,
 * lens and node the brand blue (`--brand-mark`); readable from 16px.
 */
export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        className="brand-mark-frame"
        d="M4.5 8.5V6C4.5 5.17 5.17 4.5 6 4.5H8.5M15.5 4.5H18C18.83 4.5 19.5 5.17 19.5 6V8.5M19.5 15.5V18C19.5 18.83 18.83 19.5 18 19.5H15.5M8.5 19.5H6C5.17 19.5 4.5 18.83 4.5 18V15.5"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        className="brand-mark-lens"
        d="M6.5 12C8 9.3 9.9 8.2 12 8.2C14.1 8.2 16 9.3 17.5 12C16 14.7 14.1 15.8 12 15.8C9.9 15.8 8 14.7 6.5 12Z"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <circle className="brand-mark-node" cx="12" cy="12" r="2.1" />
    </svg>
  );
}

/** First character of the display name, for the avatar. */
function initial(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?';
}

/**
 * JavaScript enhancement of the user menu (`<details>`): Escape closes it and returns focus to its
 * summary; a pointer press outside closes it. Without JavaScript the summary toggles it as usual.
 */
function useDismissibleMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const menu = ref.current;
      if (e.key !== 'Escape' || !menu?.open) {
        return;
      }
      menu.open = false;
      menu.querySelector('summary')?.focus();
    };
    const onPointerDown = (e: PointerEvent) => {
      const menu = ref.current;
      if (menu?.open && !e.composedPath().includes(menu)) {
        menu.open = false;
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);
  return ref;
}

export function GlobalHeader() {
  const { currentUser } = useShared();
  const { allows } = useCapabilities();
  const menuRef = useDismissibleMenu();
  if (!currentUser) {
    return null;
  }
  const canManageUsers = allows('user.manage');
  return (
    <header className="app-header" data-testid="global-header">
      <div className="app-header-left">
        <Link href="/projects" className="brand" data-testid="global-header-logo" aria-label="TMS ホーム">
          <BrandMark />
          <span aria-hidden="true">TMS</span>
        </Link>
        <nav className="app-nav" data-testid="global-nav" aria-label="メイン">
          <Link href="/projects" activeMatch="prefix" data-testid="nav-projects">
            プロジェクト
          </Link>
          {canManageUsers && (
            <Link href="/admin/users" activeMatch="prefix" data-testid="nav-admin-users">
              ユーザー管理
            </Link>
          )}
        </nav>
      </div>
      <div className="app-header-right">
        <details className="user-menu" data-testid="user-menu" ref={menuRef}>
          {/* Accessible name = visible text first (WCAG 2.5.3): "{表示名} のユーザーメニュー". */}
          <summary data-testid="user-menu-toggle">
            <span className="avatar" aria-hidden="true">
              {initial(currentUser.displayName)}
            </span>
            <span className="user-menu-name">{currentUser.displayName}</span>
            <span className="visually-hidden"> のユーザーメニュー</span>
            <Caret />
          </summary>
          <div className="menu-popover">
            <div className="menu-header">
              <strong>{currentUser.displayName}</strong>
              <span>{ROLE_LABEL[currentUser.role]}</span>
            </div>
            {/* Narrow screens hide the main navigation; the same destinations live here. */}
            <nav className="user-menu-nav" aria-label="メイン（メニュー）">
              <Link href="/projects" className="menu-item" activeMatch="prefix">
                プロジェクト
              </Link>
              {canManageUsers && (
                <Link href="/admin/users" className="menu-item" activeMatch="prefix">
                  ユーザー管理
                </Link>
              )}
            </nav>
            <Link href="/profile" className="menu-item" data-testid="user-menu-profile">
              プロフィール
            </Link>
            <form method="post" action="/logout?logout" data-testid="logout-form">
              <button type="submit" className="menu-item" data-testid="user-menu-logout">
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

/**
 * Heading block of a project screen: crumb back to the project list, the project name (h1),
 * the screen's own actions and the project sub-navigation.
 */
function ProjectContextHeader(props: {
  project: FrameProject;
  actions?: ReactNode;
  nameTestId?: string;
  focusHeading?: boolean;
}) {
  const { project } = props;
  const urls = projectUrls(project.id);
  const canManageTokens = useCapabilities().allows('token.manage');
  return (
    <div className="page-head" data-testid="project-context-header">
      <div className="page-head-top">
        <div className="page-title-group">
          <Link href="/projects" className="page-title-meta" data-testid="project-context-back">
            <span data-testid="link-back-to-project">プロジェクト一覧</span>
          </Link>
          <div className="page-title-row">
            <h1 data-testid="project-context-name" {...(props.focusHeading ? { tabIndex: -1, autoFocus: true } : {})}>
              {props.nameTestId ? <span data-testid={props.nameTestId}>{project.name}</span> : project.name}
            </h1>
          </div>
          <nav className="subnav" data-testid="project-context-nav" aria-label="プロジェクト">
            <Link href={urls.testcases} activeMatch="prefix" data-testid="nav-testcases">
              テストケース
            </Link>
            {canManageTokens && (
              <Link href={urls.tokens} activeMatch="prefix" data-testid="nav-tokens">
                API トークン
              </Link>
            )}
          </nav>
        </div>
        {props.actions && <div className="page-actions">{props.actions}</div>}
      </div>
    </div>
  );
}

export interface BreadcrumbItem {
  label: string;
  href?: Href;
  /** A second testid on the crumb text (e.g. the detail screen's `link-back-to-list`). */
  testId?: string;
}

function Breadcrumb({ items }: { items: ReadonlyArray<BreadcrumbItem> }) {
  return (
    <nav className="breadcrumb" data-testid="breadcrumb" aria-label="パンくずリスト">
      <ol>
        {items.map((item, i) => (
          <li key={i}>
            {item.href ? (
              <Link href={item.href} data-testid={`breadcrumb-item-${i}`}>
                {item.testId ? <span data-testid={item.testId}>{item.label}</span> : item.label}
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

/** Heading block of a screen that is not a project screen (or one under a breadcrumb). */
export function PageHead(props: {
  title: ReactNode;
  titleTestId?: string;
  /** Small text next to the title (counts, version, id). */
  meta?: ReactNode;
  /** Line under the title. */
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div className="page-head-top">
        <div className="page-title-group">
          <div className="page-title-row">
            <h1 data-testid={props.titleTestId}>{props.title}</h1>
            {props.meta && <span className="page-title-meta">{props.meta}</span>}
          </div>
          {props.description && <p className="page-title-meta">{props.description}</p>}
        </div>
        {props.actions && <div className="page-actions">{props.actions}</div>}
      </div>
    </div>
  );
}

const FLASH_CLASS = { success: 'flash flash-success', warn: 'flash flash-warn', error: 'flash flash-error' } as const;
const FLASH_DISMISSED_EVENT = 'tms:flash-dismissed';

/** Remove `?flash=` from the address bar so a reload does not show a dismissed message again. */
function dropFlashQuery() {
  const url = new URL(window.location.href);
  if (url.searchParams.has('flash')) {
    url.searchParams.delete('flash');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
}

/**
 * The page's flash message (`?flash=`): inline under the heading. With JavaScript it can be dismissed;
 * dismissing moves focus to the page heading and drops `?flash=` from the URL. Announcing it is the
 * job of `FlashAnnouncer` (a live region that outlives page changes), so once hydrated the visible
 * message carries no live role of its own and is not read twice.
 */
export function Toast() {
  const { flash } = useShared();
  const hydrated = useHydrated();
  const [dismissed, setDismissed] = useState(false);
  if (!flash || dismissed) {
    return null;
  }
  const dismiss = () => {
    setDismissed(true);
    dropFlashQuery();
    document.dispatchEvent(new Event(FLASH_DISMISSED_EVENT));
    focusPageHeading();
  };
  const liveRole = flash.kind === 'error' ? 'alert' : 'status';
  return (
    <div className="flash-slot">
      <div className={FLASH_CLASS[flash.kind]} data-testid="toast" role={hydrated ? undefined : liveRole}>
        <span className="flash-body">
          <span className="dot" aria-hidden="true" />
          <span>{flash.text}</span>
        </span>
        {hydrated && (
          <button type="button" className="flash-close" onClick={dismiss}>
            閉じる
          </button>
        )}
      </div>
    </div>
  );
}

/** Delay between a page change and filling the live region, so screen readers notice the change. */
const ANNOUNCE_DELAY_MS = 150;

/**
 * Persistent live regions for the flash message (layout, WCAG 4.1.3). They are in the document from
 * the first byte and stay across client-side navigation, empty while there is no flash; once
 * hydrated the current flash text is written into them, which screen readers announce (a region
 * inserted together with its text usually is not). Errors use the assertive region.
 */
export function FlashAnnouncer() {
  const { flash } = useShared();
  const href = useRouter().url.href;
  // One announcement per page view: the same message on a later page is announced again.
  const key = flash ? `${flash.kind}\u0000${flash.text}\u0000${href}` : '';
  const [released, setReleased] = useState<string | null>(null);
  useEffect(() => {
    if (key === '') {
      return undefined;
    }
    const timer = setTimeout(() => setReleased(key), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key]);
  useEffect(() => {
    const clear = () => setReleased(null);
    document.addEventListener(FLASH_DISMISSED_EVENT, clear);
    return () => document.removeEventListener(FLASH_DISMISSED_EVENT, clear);
  }, []);
  const live = flash && released === key ? flash : null;
  return (
    <div className="visually-hidden">
      <div role="status">{live && live.kind !== 'error' ? live.text : ''}</div>
      <div role="alert">{live?.kind === 'error' ? live.text : ''}</div>
    </div>
  );
}

/**
 * Everything between the global header and the page body: the project heading block (or a breadcrumb and
 * its optional right-side slot), the screen's own heading (`head`), then the flash message.
 */
export function PageFrame(props: {
  project?: FrameProject;
  /** Actions shown at the right of the project heading block (project screens only). */
  projectActions?: ReactNode;
  /** Extra testid on the project name inside the h1 (the list screen's `project-name`). */
  projectNameTestId?: string;
  /**
   * On a landing with `?flash=`, the project h1 takes focus in the server HTML too (`autofocus`), so a
   * redirect without JavaScript does not leave focus on <body> (I-42; the detail page does the same). For
   * screens with no control of their own that should take focus on landing (the S-08 list).
   */
  focusHeadingOnFlash?: boolean;
  breadcrumb?: ReadonlyArray<BreadcrumbItem>;
  /**
   * Shown at the right end of the breadcrumb's line (on its own line under it on phones): screen-level
   * navigation that belongs to the breadcrumb's context, such as the detail's review queue bar.
   */
  breadcrumbAside?: ReactNode;
  head?: ReactNode;
  children: ReactNode;
}) {
  const { currentUser } = useShared();
  const href = useRouter().url.href;
  const showProjectHead = props.project && currentUser && !props.breadcrumb;
  const focusHeading =
    props.focusHeadingOnFlash === true && new URL(href, 'http://localhost').searchParams.has('flash');
  return (
    <>
      {showProjectHead && props.project && (
        <ProjectContextHeader
          project={props.project}
          actions={props.projectActions}
          nameTestId={props.projectNameTestId}
          focusHeading={focusHeading}
        />
      )}
      {props.breadcrumb &&
        (props.breadcrumbAside ? (
          <div className="breadcrumb-row">
            <Breadcrumb items={props.breadcrumb} />
            {props.breadcrumbAside}
          </div>
        ) : (
          <Breadcrumb items={props.breadcrumb} />
        ))}
      {props.head}
      {/* Keyed by URL: a navigation to another flash shows it even if the previous one was dismissed. */}
      <Toast key={href} />
      {props.children}
    </>
  );
}

/**
 * "May this user …?" for rendering only, from the same capability table the loaders, actions and API
 * routes enforce (src/domain/rbac.ts).
 */
export function useCapabilities() {
  const { currentUser } = useShared();
  return {
    allows: (capability: Capability) => (currentUser ? can(currentUser.role, capability) : false),
    userId: currentUser?.id,
  };
}

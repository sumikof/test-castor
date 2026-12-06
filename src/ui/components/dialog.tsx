// Full-page modal dialog: rendered by the page whose URL opens it (e.g. /projects/new), so it works
// without JavaScript. Closing is a link back to the underlying page; with JavaScript Escape does the same.
import { Link, useRouter } from '@void/react';
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Href } from 'void/routes';
import { rememberDialogOpener } from './focus';

export function Dialog(props: {
  testId: string;
  title: ReactNode;
  titleTestId?: string;
  /** Where Cancel / ✕ / Escape lead. Omit to make the dialog closable only by its own buttons. */
  closeHref?: Href;
  closeTestId?: string;
  overlayTestId?: string;
  /** 640px instead of 520px (long forms). */
  wide?: boolean;
  /** `danger` tints the dialog for destructive confirmations. */
  tone?: 'default' | 'danger';
  /**
   * What the dialog asks and what confirming does (question, subject, consequences): rendered first in
   * the body and referenced by `aria-describedby`, so a screen reader announces it with the title even
   * when focus starts on the confirm button (I-33).
   */
  description?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const router = useRouter();
  const dialogRef = useRef<HTMLDivElement>(null);
  const { closeHref } = props;
  // With JavaScript, make everything outside the dialog inert (focus and the accessibility tree stay
  // inside, WCAG 2.4.3) and move focus into the dialog so keyboard and screen reader users start there:
  // on its confirm button when it marks one (`SubmitButton initialFocus`: Enter confirms, I-22), else on
  // the dialog itself.
  // The element that opened the dialog (on the page underneath) is remembered so that closing the dialog
  // can return focus to it (focus.ts).
  useEffect(() => {
    rememberDialogOpener();
    const el = dialogRef.current;
    if (!el) {
      return undefined;
    }
    const made: Array<Element> = [];
    for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement?.children ?? [])) {
        if (sibling !== node && !sibling.hasAttribute('inert') && sibling.tagName !== 'SCRIPT') {
          sibling.setAttribute('inert', '');
          made.push(sibling);
        }
      }
    }
    if (!el.contains(document.activeElement)) {
      (el.querySelector<HTMLElement>('[data-initial-focus]') ?? el).focus();
    }
    return () => {
      for (const sibling of made) {
        sibling.removeAttribute('inert');
      }
    };
  }, []);
  useEffect(() => {
    if (!closeHref) {
      return undefined;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void router.visit(closeHref);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [closeHref, router]);
  const classes = ['dialog', props.wide ? 'dialog-wide' : '', props.tone === 'danger' ? 'dialog-danger' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className="dialog-backdrop" data-testid={props.overlayTestId ?? 'dialog-overlay'}>
      <div
        ref={dialogRef}
        className={classes}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={props.description ? descriptionId : undefined}
        data-testid={props.testId}
        tabIndex={-1}
      >
        <div className="dialog-header">
          <h2 id={titleId} data-testid={props.titleTestId}>
            {props.title}
          </h2>
          {closeHref && (
            <Link href={closeHref} className="dialog-close" data-testid={props.closeTestId} aria-label="閉じる">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="18" y1="6" x2="6" y2="18" />
              </svg>
            </Link>
          )}
        </div>
        <div className="dialog-body">
          {props.description && (
            <div id={descriptionId} className="dialog-description">
              {props.description}
            </div>
          )}
          {props.children}
        </div>
      </div>
    </div>
  );
}

/**
 * Marks the element a dialog opens with focus on: `autofocus` in the server HTML (also without
 * JavaScript) and `data-initial-focus` for the dialog's own focus move once hydrated. For a link (e.g.
 * the safe step of a warned confirmation, I-36); `SubmitButton initialFocus` does the same.
 */
export const initialFocusProps = { autoFocus: true, 'data-initial-focus': '' } as const;

/** Cancel link + primary submit button row: the dialog's footer. */
export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="dialog-actions">{children}</div>;
}

export function CancelLink({ href, testId, label = 'キャンセル' }: { href: Href; testId: string; label?: string }) {
  return (
    <Link href={href} className="btn btn-secondary" data-testid={testId}>
      {label}
    </Link>
  );
}

const SUBMIT_CLASS = {
  primary: 'btn btn-primary',
  secondary: 'btn btn-secondary',
  danger: 'btn btn-danger',
  /** A confirmation that leaves a warning open (approving a drifted or stale case, I-36): drift colours. */
  warn: 'btn btn-warn',
} as const;

export function SubmitButton({
  testId,
  children,
  primary = true,
  variant,
  initialFocus = false,
}: {
  testId: string;
  children: ReactNode;
  primary?: boolean;
  /**
   * Overrides `primary`; `danger` for destructive confirmations (revoke, archive), `warn` for one the
   * dialog warns about (it then starts on the dialog's safe step, not here: no `initialFocus`).
   */
  variant?: keyof typeof SUBMIT_CLASS;
  /**
   * The dialog opens with focus here, so Enter confirms: `autofocus` in the server HTML (without
   * JavaScript too, I-33) and the dialog's own focus move once hydrated. For reversible steps of a
   * review (status changes, drift); an irreversible one (token revocation) leaves focus on the dialog,
   * and a warned one (I-36) puts it on the safe step instead (`initialFocusProps`).
   */
  initialFocus?: boolean;
}) {
  return (
    <button
      type="submit"
      className={SUBMIT_CLASS[variant ?? (primary ? 'primary' : 'secondary')]}
      data-testid={testId}
      data-initial-focus={initialFocus ? '' : undefined}
      autoFocus={initialFocus}
    >
      {children}
    </button>
  );
}

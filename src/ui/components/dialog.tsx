// Full-page modal dialog: rendered by the page whose URL opens it (e.g. /projects/new), so it works
// without JavaScript. Closing is a link back to the underlying page; with JavaScript Escape does the same.
import { Link, useRouter } from '@void/react';
import { useEffect, useId } from 'react';
import type { ReactNode } from 'react';
import type { Href } from 'void/routes';

export function Dialog(props: {
  testId: string;
  title: ReactNode;
  titleTestId?: string;
  /** Where Cancel / ✕ / Escape lead. Omit to make the dialog closable only by its own buttons. */
  closeHref?: Href;
  closeTestId?: string;
  overlayTestId?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const router = useRouter();
  const { closeHref } = props;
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
  return (
    <div className="dialog-backdrop" data-testid={props.overlayTestId ?? 'dialog-overlay'}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid={props.testId}>
        <div className="dialog-header">
          <h2 id={titleId} data-testid={props.titleTestId}>
            {props.title}
          </h2>
          {closeHref && props.closeTestId && (
            <Link href={closeHref} className="dialog-close" data-testid={props.closeTestId} aria-label="閉じる">
              ✕
            </Link>
          )}
        </div>
        {props.children}
      </div>
    </div>
  );
}

/** Cancel link + primary submit button row. */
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

export function SubmitButton({
  testId,
  children,
  primary = true,
}: {
  testId: string;
  children: ReactNode;
  primary?: boolean;
}) {
  return (
    <button type="submit" className={primary ? 'btn btn-primary' : 'btn btn-secondary'} data-testid={testId}>
      {children}
    </button>
  );
}

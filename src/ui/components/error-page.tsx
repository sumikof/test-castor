// Error pages (403 / 404 / other; docs/design/juice/c4-create-b.html, I-40): one bordered record with
// the status code in mono and a marker, an h1, one explanation, the facts (request path, roles) in a
// subtle box, and the way back. 「前のページへ」 needs the browser history, so it appears only with
// JavaScript; without it the page still has the link to the project list.
import { Link, useRouter } from '@void/react';
import type { ReactNode } from 'react';
import { useHydrated } from './hydrated';

export interface ErrorFact {
  label: string;
  value: string;
  code?: boolean;
}

export function ErrorCard(props: {
  code: number;
  /** Marker right of the code (e.g. 未観測 / 権限不足). */
  marker?: ReactNode;
  title: ReactNode;
  titleTestId: string;
  description: ReactNode;
  descriptionTestId: string;
  /** Facts about the request (`code`: shown in mono, e.g. the path). */
  facts?: ReadonlyArray<ErrorFact>;
  factsTestId?: string;
}) {
  const hydrated = useHydrated();
  return (
    <div className="error-page">
      <article className="error-card" aria-labelledby="error-title">
        <div className="error-code-row">
          <span className="error-code">{props.code}</span>
          {props.marker}
        </div>
        <h1 id="error-title" className="error-title" data-testid={props.titleTestId}>
          {props.title}
        </h1>
        <p className="error-desc" data-testid={props.descriptionTestId}>
          {props.description}
        </p>
        {props.facts && props.facts.length > 0 && (
          <dl className="error-facts" data-testid={props.factsTestId}>
            {props.facts.map((fact) => (
              <div key={fact.label} className="error-fact">
                <dt>{fact.label}:</dt>
                <dd>{fact.code ? <code>{fact.value}</code> : fact.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="error-actions">
          <Link href="/projects" className="btn btn-primary" data-testid="error-back-projects">
            プロジェクト一覧へ
          </Link>
          {hydrated && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => window.history.back()}
              data-testid="error-back-history"
            >
              前のページへ
            </button>
          )}
        </div>
      </article>
    </div>
  );
}

/** The requested path (no query string: it may carry tokens or search text), for the facts box. */
export function useRequestPath(): string {
  return useRouter().url.pathname;
}

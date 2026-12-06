// Status pills, ownership pills, drift / stale markers and attention counts (DESIGN.md §6). Text always
// carries the meaning; colour and the dot only repeat it.
import { Link } from '@void/react';
import type { ComponentProps, ReactNode } from 'react';
import type { Ownership, Status } from '../../schemas/enums';

/** Status pill: the enum name (`draft` / `approved` / `archived`) is the label, as in the API and the filters. */
export function StatusPill({ status, testId }: { status: Status; testId?: string }) {
  return (
    <span className={`pill pill-${status}`}>
      <span className="dot" aria-hidden="true" />
      <span data-testid={testId}>{status}</span>
    </span>
  );
}

/** Generic pill with a dot (token state, role, identity state). */
export function Pill({
  tone,
  children,
  testId,
}: {
  tone: 'success' | 'neutral' | 'agent' | 'human';
  children: ReactNode;
  testId?: string;
}) {
  return (
    <span className={`pill pill-${tone}`} data-testid={testId}>
      <span className="dot" aria-hidden="true" />
      {children}
    </span>
  );
}

/**
 * Who owns the test case: an agent sync (`machine`, labelled with its origin when known) or a person.
 * `glyph` keeps the legacy emoji the regression contract reads (👻 / 👤) out of sight and out of the
 * accessibility tree; the visible label says the same in words. `labelled`: the surrounding markup
 * already says 所有 (the detail's attribute row), so the pill reads as its visible text alone.
 */
export function OwnershipPill(props: {
  ownership: Ownership;
  origin?: string | null;
  testId?: string;
  glyph?: boolean;
  labelled?: boolean;
}) {
  const machine = props.ownership === 'machine';
  const label = machine ? (props.origin ?? 'machine') : 'human';
  return (
    <span
      className={machine ? 'pill pill-agent' : 'pill pill-human'}
      data-testid={props.testId}
      title={props.ownership}
    >
      <span className="dot" aria-hidden="true" />
      {props.glyph && (
        <span className="visually-hidden" aria-hidden="true">
          {machine ? '👻' : '👤'}
        </span>
      )}
      {props.labelled ? (
        <span>{label}</span>
      ) : (
        <>
          <span className="visually-hidden">{machine ? '所有: machine（エージェント）' : '所有: human'}</span>
          <span aria-hidden="true">{label}</span>
        </>
      )}
    </span>
  );
}

export function DriftMarker({ testId, label = 'drift' }: { testId?: string; label?: ReactNode }) {
  return (
    <span className="marker marker-drift" data-testid={testId}>
      {label}
    </span>
  );
}

export function StaleMarker({ testId, label = 'stale' }: { testId?: string; label?: ReactNode }) {
  return (
    <span className="marker marker-stale" data-testid={testId}>
      {label}
    </span>
  );
}

export type AttentionKind = 'review' | 'drift' | 'stale';

/**
 * An attention count (要レビュー / drift / stale) as a link to the list filtered to exactly those rows
 * (the count must equal the rows the link shows). `summary`: label + count, a zero count stays a link
 * in the neutral style. `cell`: the count alone in a table cell; zero is a quiet 「—」 (read as 0 件)
 * instead of a link.
 */
export function AttentionLink(props: {
  kind: AttentionKind;
  count: number;
  href: ComponentProps<typeof Link>['href'];
  label: string;
  size?: 'summary' | 'cell';
  /** The link is the current view (`aria-current="true"`). */
  current?: boolean;
  /** A breakdown of the count as the link's tooltip (e.g. 「うち自動取り込み n 件」). */
  title?: string | undefined;
  testId?: string;
}) {
  const cell = props.size === 'cell';
  if (cell && props.count === 0) {
    return (
      <span className="attention-zero" data-testid={props.testId}>
        <span aria-hidden="true">—</span>
        <span className="visually-hidden">0 件</span>
      </span>
    );
  }
  const classes = ['attention-link', `is-${props.kind}`, cell && 'attention-link-cell', props.count === 0 && 'is-zero'];
  return (
    <Link
      href={props.href}
      className={classes.filter(Boolean).join(' ')}
      data-testid={props.testId}
      aria-current={props.current ? 'true' : undefined}
      title={props.title}
    >
      <span className="dot" aria-hidden="true" />
      {cell ? (
        <>
          <span>{props.count}</span>
          <span className="visually-hidden"> 件</span>
        </>
      ) : (
        <>
          <span>{props.label}</span>
          <strong>{props.count}</strong>
        </>
      )}
    </Link>
  );
}

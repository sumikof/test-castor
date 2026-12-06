// Times in the UI (DESIGN.md §6 日時): one `<time>` element with the machine-readable value and the
// absolute UTC time in its title, so every screen writes it the same way.
import type { ReactNode } from 'react';
import { formatDateTime, formatDateTimeWithZone, formatRelativeTime, isoDateTime } from '../format';

/**
 * 「n分前」 against `now` (from the loader, so server and client render the same text). `title` reads
 * 「{titleLabel} YYYY-MM-DD HH:mm UTC{titleSuffix}」; `children` wraps the relative text (e.g. 「（n分前）」).
 */
export function RelativeTime(props: {
  at: number;
  now: number;
  className?: string;
  titleLabel?: string;
  titleSuffix?: string;
  testId?: string;
  children?: (relative: string) => ReactNode;
}) {
  const relative = formatRelativeTime(props.at, props.now);
  const absolute = formatDateTimeWithZone(props.at);
  return (
    <time
      className={props.className}
      dateTime={isoDateTime(props.at)}
      data-testid={props.testId}
      title={`${props.titleLabel ? `${props.titleLabel} ` : ''}${absolute}${props.titleSuffix ?? ''}`}
    >
      {props.children ? props.children(relative) : relative}
    </time>
  );
}

/** An absolute time `YYYY-MM-DD HH:mm` (the column says UTC; the title spells it out). */
export function DateTime({ at, className }: { at: number; className?: string }) {
  return (
    <time className={className} dateTime={isoDateTime(at)} title={formatDateTimeWithZone(at)}>
      {formatDateTime(at)}
    </time>
  );
}

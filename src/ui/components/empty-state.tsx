// Empty state (DESIGN.md §6): what would be here, why it is empty, and the one way forward.
import type { ReactNode } from 'react';

/**
 * Centred block shown instead of a list or a panel that has nothing to show.
 *
 * Heading rule: the title is a heading one level below the heading it sits under, so the outline
 * stays intact — `2` when the empty state replaces the page body under the h1 (lists, the hub),
 * `3` inside a section that has its own h2 (tokens, users). Error pages use `ErrorCard` (error-page.tsx). An empty state inside a section that already names what is missing (a detail tab) has
 * no title, only the one-line `description`.
 */
export function EmptyState(props: {
  title?: ReactNode;
  /**
   * `start`: a left-aligned guide (720px) instead of the centred block — for an empty state that walks
   * through steps (a project's 「はじめかた」), where centred text would be hard to follow.
   */
  align?: 'center' | 'start';
  headingLevel?: 2 | 3;
  titleTestId?: string;
  description?: ReactNode;
  descriptionTestId?: string;
  /** Extra content between the description and the actions (e.g. the hub's first steps). */
  children?: ReactNode;
  actions?: ReactNode;
  testId?: string;
  /** Screen hook for content inside the block (not for restyling the block itself). */
  className?: string;
}) {
  const Heading = `h${props.headingLevel ?? 2}` as const;
  const classes = ['empty-state', props.align === 'start' && 'is-guide', props.className].filter(Boolean).join(' ');
  return (
    <div className={classes} data-testid={props.testId}>
      {props.title !== undefined && (
        <Heading className="empty-state-title" data-testid={props.titleTestId}>
          {props.title}
        </Heading>
      )}
      {props.description !== undefined && (
        <p className="empty-state-text" data-testid={props.descriptionTestId}>
          {props.description}
        </p>
      )}
      {props.children}
      {props.actions && <div className="empty-state-actions">{props.actions}</div>}
    </div>
  );
}

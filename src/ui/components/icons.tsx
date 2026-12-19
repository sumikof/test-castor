// Shared line icons (DESIGN.md §6). Decorative: the accessible name comes from the surrounding text.
import type { ReactNode } from 'react';

function LineIcon({ className, size, children }: { className?: string; size?: number; children: ReactNode }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function PlusIcon() {
  return (
    <LineIcon size={14}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </LineIcon>
  );
}

/** Disclosure caret (menus, the filter disclosure, 一括操作): points down, or up when `open`. */
export function Caret({ open = false }: { open?: boolean }) {
  return (
    <LineIcon className="caret">
      <polyline points={open ? '6 15 12 9 18 15' : '6 9 12 15 18 9'} />
    </LineIcon>
  );
}

/** Step chevron (前へ / 次へ, 承認して次へ). */
export function ChevronIcon({ dir }: { dir: 'prev' | 'next' }) {
  return (
    <LineIcon className="chevron">
      <polyline points={dir === 'next' ? '9 6 15 12 9 18' : '15 6 9 12 15 18'} />
    </LineIcon>
  );
}

/** Warning triangle: an action that leaves something unresolved (承認 with drift still open). */
export function WarnIcon() {
  return (
    <LineIcon size={12}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </LineIcon>
  );
}

/** Eye: read-only (閲覧のみ). */
export function EyeIcon() {
  return (
    <LineIcon size={14}>
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </LineIcon>
  );
}

/** Magnifier: the list's search box (c3-list-b). */
export function SearchIcon() {
  return (
    <LineIcon className="search-icon" size={14}>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </LineIcon>
  );
}

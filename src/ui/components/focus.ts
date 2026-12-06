// Focus management for client-side navigation and full-page dialogs (WCAG 2.4.3, 4.1.3; I-03).
// Void swaps pages without a document load and leaves focus on <body>; these helpers put it back
// somewhere meaningful. Everything here runs only in the browser (effects and event handlers).
import { useRouter } from '@void/react';
import { useEffect, useRef } from 'react';

/** sessionStorage key of the element that opened the current dialog page (survives document loads). */
const OPENER_KEY = 'tms:dialog-opener';
/** sessionStorage key of the last activated link or button (the candidate opener). */
const ACTIVATED_KEY = 'tms:last-activated';
/** An activation older than this is not taken as the opener of a dialog shown later. */
const OPENER_MAX_AGE_MS = 10 * 60_000;

interface Activation {
  /** pathname of the page the element was on. */
  path: string;
  testId?: string;
  id?: string;
  at: number;
}

function isActivation(value: unknown): value is Activation {
  return (
    typeof value === 'object' &&
    value !== null &&
    'path' in value &&
    typeof value.path === 'string' &&
    'at' in value &&
    typeof value.at === 'number'
  );
}

function readStored(key: string): Activation | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    const value: unknown = raw ? JSON.parse(raw) : null;
    return isActivation(value) ? value : null;
  } catch {
    return null;
  }
}

function store(key: string, value: Activation | null): void {
  try {
    if (value) {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Storage disabled: focus falls back to the page heading.
  }
}

function isDialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

/** The page's h1, made programmatically focusable. */
function pageHeading(): HTMLElement | null {
  const h1 = document.querySelector<HTMLElement>('main h1');
  if (h1 && !h1.hasAttribute('tabindex')) {
    h1.setAttribute('tabindex', '-1');
  }
  return h1;
}

/** Focus the page heading without scrolling; falls back to `<main>`. */
export function focusPageHeading(): void {
  const target = pageHeading() ?? document.getElementById('main');
  if (!target) {
    return;
  }
  if (target.tagName === 'MAIN' && !target.hasAttribute('tabindex')) {
    target.setAttribute('tabindex', '-1');
  }
  target.focus({ preventScroll: true });
}

function findStoredElement(a: Activation): HTMLElement | null {
  const el = a.testId
    ? document.querySelector<HTMLElement>(`[data-testid="${CSS.escape(a.testId)}"]`)
    : a.id
      ? document.getElementById(a.id)
      : null;
  if (!el || el.closest('[inert]') || el.getClientRects().length === 0) {
    return null;
  }
  return el;
}

/**
 * A dialog page records who opened it: the link or button last activated on another page. Called by
 * `Dialog` on mount; the record is consumed when the user comes back to that page (see useRouteFocus).
 */
export function rememberDialogOpener(): void {
  const last = readStored(ACTIVATED_KEY);
  if (last && last.path !== window.location.pathname && Date.now() - last.at < OPENER_MAX_AGE_MS) {
    store(OPENER_KEY, last);
  }
}

/**
 * After the dialog closes: back on the opener's page without a flash (Escape / ✕ / Cancel, not a
 * completed action) the opener gets focus again if it still exists. Returns whether it did.
 */
function restoreDialogOpener(): boolean {
  const opener = readStored(OPENER_KEY);
  if (!opener) {
    return false;
  }
  store(OPENER_KEY, null);
  const url = new URL(window.location.href);
  if (opener.path !== url.pathname || url.searchParams.has('flash')) {
    return false;
  }
  const el = findStoredElement(opener);
  if (!el) {
    return false;
  }
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest' });
  return true;
}

/** Remember the last activated link / button / summary (a dialog page may need it as its opener). */
function isElement(target: EventTarget | null): target is Element {
  return target !== null && 'closest' in target && typeof target.closest === 'function';
}

function onActivate(e: Event): void {
  const target = isElement(e.target) ? e.target.closest('a[href], button, summary') : null;
  if (!target || target.closest('[role="dialog"]')) {
    return;
  }
  const holder = target.closest<HTMLElement>('[data-testid]');
  store(ACTIVATED_KEY, {
    path: window.location.pathname,
    testId: target.getAttribute('data-testid') ?? holder?.dataset.testid,
    id: target.id || undefined,
    at: Date.now(),
  });
}

/**
 * The review queue's next step (I-22): on a case opened from a list (`?from=`), its primary action
 * (`data-primary-action`: the header's, or the Diff tab's decision) gets focus, so a keyboard review is
 * Enter (open the confirmation, whose confirm button has focus) and Enter. Returns whether it did.
 */
function focusQueuePrimary(): boolean {
  if (!new URL(window.location.href).searchParams.has('from')) {
    return false;
  }
  const el = document.querySelector<HTMLElement>('main [data-primary-action]');
  if (!el || el.closest('[inert]')) {
    return false;
  }
  el.focus({ preventScroll: true });
  return true;
}

/**
 * Layout hook. After a client-side navigation to another path, focus moves to the page's h1 (or back
 * to the element that opened a dialog that was just dismissed). Query-only changes on the same path
 * (filters, paging, tabs) keep focus where it is unless the focused element disappeared. A dialog
 * page focuses itself (`Dialog`), so nothing is done while one is open. Within a review queue
 * (`?from=`), landing after a step (`?flash=`, also on a document load) or losing focus on a tab change
 * focuses the case's primary action instead (`focusQueuePrimary`). Any other landing with a flash (also
 * on a document load: the end of a queue, a save without one) focuses the h1, never leaving <body> (I-36).
 */
export function useRouteFocus(): void {
  const router = useRouter();
  const href = router.url.href;
  const previous = useRef<string | null>(null);
  useEffect(() => {
    document.addEventListener('click', onActivate, true);
    return () => document.removeEventListener('click', onActivate, true);
  }, []);
  useEffect(() => {
    const before = previous.current;
    previous.current = href;
    if (isDialogOpen()) {
      return;
    }
    if (restoreDialogOpener()) {
      return;
    }
    const landed = new URL(href).searchParams.has('flash');
    if (before === null) {
      // First render after a document load: the browser starts at the top of the document, unless
      // this is the landing of a completed action (PRG with a flash): the queue's next primary action,
      // else the page heading (the queue's end back on the list, a save without a queue; I-36).
      if (landed && !focusQueuePrimary()) {
        focusPageHeading();
      }
      return;
    }
    const samePath = new URL(before).pathname === new URL(href).pathname;
    const active = document.activeElement;
    const lost = !active || active === document.body || !active.isConnected;
    if (before !== href && (!samePath || lost)) {
      if ((landed || samePath) && focusQueuePrimary()) {
        return;
      }
      focusPageHeading();
    }
  }, [href]);
}

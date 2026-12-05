import { useEffect } from 'react';

const SUBMITTING = 'submitting';
/**
 * A submission that has not replaced the page after this long was stopped (browser Stop button,
 * cancelled navigation: no event fires for those), so the form is unlocked again (C2-11).
 */
const SUBMIT_UNLOCK_MS = 15_000;

function unmarkButton(button: HTMLElement): void {
  button.classList.remove('is-loading');
  button.removeAttribute('aria-busy');
}

function clearPending(): void {
  for (const form of document.querySelectorAll<HTMLFormElement>('form[data-submitting]')) {
    delete form.dataset[SUBMITTING];
  }
  for (const button of document.querySelectorAll<HTMLElement>('.is-loading')) {
    unmarkButton(button);
  }
}

function isForm(target: EventTarget | null): target is HTMLFormElement {
  return target !== null && 'nodeName' in target && target.nodeName === 'FORM';
}

/**
 * Pending state for native POST forms once JavaScript runs (C1-10): the first submission of a form
 * marks its submit button `is-loading` / `aria-busy`, and further submissions of that form are
 * cancelled until the page is replaced, so a double click sends one request. The button is not
 * `disabled`: that would drop its name/value from the form data. Submissions that a component already
 * handled (`defaultPrevented`) and GET forms are left alone; without JavaScript forms work unchanged.
 * A page restored from the back/forward cache starts clean, and a form whose submission has not
 * replaced the page within SUBMIT_UNLOCK_MS is unlocked (C2-11).
 */
export function useSubmitGuard(): void {
  useEffect(() => {
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (event.defaultPrevented || !isForm(form) || form.method !== 'post') {
        return;
      }
      if (form.dataset[SUBMITTING] !== undefined) {
        event.preventDefault();
        return;
      }
      form.dataset[SUBMITTING] = '';
      const button = event.submitter;
      if (button?.classList.contains('btn')) {
        button.classList.add('is-loading');
        button.setAttribute('aria-busy', 'true');
      }
      setTimeout(() => {
        delete form.dataset[SUBMITTING];
        if (button) {
          unmarkButton(button);
        }
      }, SUBMIT_UNLOCK_MS);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        clearPending();
      }
    };
    document.addEventListener('submit', onSubmit);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('submit', onSubmit);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);
}

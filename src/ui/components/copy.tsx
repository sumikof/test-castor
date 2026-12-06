// Copy-to-clipboard button. It needs JavaScript, so the server renders it hidden and it appears
// once hydrated; the text it copies is always on the page as well.
import { useEffect, useRef, useState } from 'react';
import { useHydrated } from './hydrated';

export function CopyButton({
  text,
  testId,
  label = 'コピー',
  small = false,
}: {
  text: string;
  testId: string;
  label?: string;
  /** `.btn-sm`: next to a line of text or code (DESIGN.md §6). */
  small?: boolean;
}) {
  const ready = useHydrated();
  const [result, setResult] = useState<'ok' | 'failed' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onClick = async () => {
    const ok = await navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
    setResult(ok ? 'ok' : 'failed');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setResult(null), 2000);
  };
  return (
    <button
      type="button"
      className={small ? 'btn btn-secondary btn-sm' : 'btn btn-secondary'}
      data-testid={testId}
      hidden={!ready}
      onClick={() => void onClick()}
    >
      <span aria-live="polite">
        {result === 'ok' ? 'コピーしました ✓' : result === 'failed' ? 'コピーに失敗しました' : label}
      </span>
    </button>
  );
}

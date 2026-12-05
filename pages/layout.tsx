import type { ReactNode } from 'react';
import '../src/ui/app.css';
import { GlobalHeader } from '../src/ui/components/frame';
import { useSubmitGuard } from '../src/ui/components/submit-guard';

export default function RootLayout({ children }: { children: ReactNode }) {
  useSubmitGuard();
  return (
    <>
      <a className="skip-link" href="#main">
        本文へスキップ
      </a>
      <GlobalHeader />
      <main id="main" data-testid="main">
        {children}
      </main>
    </>
  );
}

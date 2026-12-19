import type { ReactNode } from 'react';
import '../src/ui/app.css';
import { useRouteFocus } from '../src/ui/components/focus';
import { FlashAnnouncer, GlobalHeader } from '../src/ui/components/frame';
import { useSubmitGuard } from '../src/ui/components/submit-guard';

export default function RootLayout({ children }: { children: ReactNode }) {
  useSubmitGuard();
  useRouteFocus();
  return (
    <>
      <a className="skip-link" href="#main">
        本文へスキップ
      </a>
      <GlobalHeader />
      <main id="main" data-testid="main">
        {children}
      </main>
      <FlashAnnouncer />
    </>
  );
}

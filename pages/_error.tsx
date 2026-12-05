import type { ErrorPageProps } from '@void/react';
import { PageFrame } from '../src/ui/components/frame';
import NotFoundPage from './_not-found';

export default function ErrorPage({ error }: ErrorPageProps) {
  if (error.status === 403) {
    return (
      <PageFrame>
        <div className="auth-card">
          <h1 data-testid="page-403-title">アクセスできません</h1>
          <p data-testid="page-403-message">このページを表示する権限がありません。</p>
        </div>
      </PageFrame>
    );
  }
  if (error.status === 404) {
    return <NotFoundPage />;
  }
  return (
    <PageFrame>
      <div className="auth-card">
        <h1 data-testid="page-error-title">エラーが発生しました</h1>
        <p data-testid="page-error-message">
          {error.status >= 500 ? 'しばらくしてから再度お試しください。' : error.message}
        </p>
      </div>
    </PageFrame>
  );
}

import { Link } from '@void/react';
import { PageFrame } from '../src/ui/components/frame';

export default function NotFoundPage() {
  return (
    <PageFrame>
      <div className="empty-state">
        <h1 data-testid="page-404-title">ページが見つかりません</h1>
        <p>
          <Link href="/projects">プロジェクト一覧へ戻る</Link>
        </p>
      </div>
    </PageFrame>
  );
}

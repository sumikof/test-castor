import { useShared } from '@void/react';
import type { ErrorPageProps } from '@void/react';
import { CAPABILITY_MIN_ROLE, capabilityOfForbiddenMessage } from '../src/domain/rbac';
import { Pill } from '../src/ui/components/badges';
import { ErrorCard } from '../src/ui/components/error-page';
import type { ErrorFact } from '../src/ui/components/error-page';
import { PageFrame } from '../src/ui/components/frame';
import { CAPABILITY_LABEL, ROLE_LABEL } from '../src/ui/format';
import NotFoundPage from './_not-found';

/** 403: who the user is and, when the guard named the capability, the role it needs (rbac.ts table). */
function ForbiddenPage({ message }: { message: string }) {
  const { currentUser } = useShared();
  const capability = capabilityOfForbiddenMessage(message);
  const facts: Array<ErrorFact> = [];
  if (currentUser) {
    facts.push({ label: '現在のロール', value: `${ROLE_LABEL[currentUser.role]}（${currentUser.role}）` });
  }
  if (capability) {
    const min = CAPABILITY_MIN_ROLE[capability];
    facts.push({
      label: '必要なロール',
      value: `${ROLE_LABEL[min]}（${min}）${min === 'admin' ? '' : '以上'} — ${CAPABILITY_LABEL[capability]}`,
    });
  }
  return (
    <PageFrame>
      <ErrorCard
        code={403}
        marker={<Pill tone="neutral">権限不足</Pill>}
        title="この領域を操作する権限がありません"
        titleTestId="page-403-title"
        description="このページの操作に必要なロールが、現在のアカウントに付与されていません。ロールの変更は管理者に依頼してください。"
        descriptionTestId="page-403-message"
        facts={facts}
        factsTestId="page-403-roles"
      />
    </PageFrame>
  );
}

export default function ErrorPage({ error }: ErrorPageProps) {
  if (error.status === 403) {
    return <ForbiddenPage message={error.message} />;
  }
  if (error.status === 404) {
    return <NotFoundPage />;
  }
  return (
    <PageFrame>
      <ErrorCard
        code={error.status}
        title="エラーが発生しました"
        titleTestId="page-error-title"
        description={error.status >= 500 ? 'しばらくしてから再度お試しください。' : error.message}
        descriptionTestId="page-error-message"
      />
    </PageFrame>
  );
}

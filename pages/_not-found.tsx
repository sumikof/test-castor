import { ErrorCard, useRequestPath } from '../src/ui/components/error-page';
import type { ErrorFact } from '../src/ui/components/error-page';
import { PageFrame } from '../src/ui/components/frame';

const TESTCASE_PATH = /^\/projects\/[^/]+\/testcases\/[^/]+/;

export default function NotFoundPage() {
  const path = useRequestPath();
  const facts: Array<ErrorFact> = [{ label: 'リクエストパス', value: path, code: true }];
  if (TESTCASE_PATH.test(path)) {
    facts.push({
      label: 'ヒント',
      value:
        'テストケースは削除されず、アーカイブしても同じ URL で開けます。ID が正しいか、一覧の検索（ID の前方一致）で確かめてください。',
    });
  }
  return (
    <PageFrame>
      <ErrorCard
        code={404}
        marker={
          <span className="marker marker-drift">
            <span className="dot" aria-hidden="true" />
            未観測
          </span>
        }
        title="このページは観測されていません"
        titleTestId="page-404-title"
        description="URL のページ・プロジェクト・テストケースは存在しないか、このアカウントの組織からは見えません。"
        descriptionTestId="page-404-message"
        facts={facts}
        factsTestId="page-404-facts"
      />
    </PageFrame>
  );
}

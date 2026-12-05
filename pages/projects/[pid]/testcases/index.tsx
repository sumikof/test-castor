import { TestCaseListPage } from '../../../../src/ui/components/testcase-list';
import type { Props } from './index.server';

export default function TestCaseList(props: Props) {
  return <TestCaseListPage {...props} />;
}

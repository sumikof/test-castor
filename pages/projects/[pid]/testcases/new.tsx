import { Link } from '@void/react';
import { DialogActions } from '../../../../src/ui/components/dialog';
import { ValidatedForm, useFieldErrors } from '../../../../src/ui/components/fields';
import { PageFrame } from '../../../../src/ui/components/frame';
import { TestCaseFields } from '../../../../src/ui/components/testcase-fields';
import { projectUrls } from '../../../../src/ui/urls';
import type { Props } from './new.server';

export default function NewTestCase({ project, values }: Props) {
  const errors = useFieldErrors();
  const list = projectUrls(project.id).testcases;
  return (
    <PageFrame
      project={project}
      breadcrumb={[
        { label: 'プロジェクト', href: '/projects' },
        { label: project.name, href: list },
        { label: 'テストケース', href: list },
        { label: '新規作成' },
      ]}
    >
      <h1 data-testid="page-title">テストケース作成</h1>
      {errors.form && (
        <div className="alert alert-error" role="alert" data-testid="form-error">
          {errors.form}
        </div>
      )}
      <ValidatedForm action="?create" testId="testcase-create-form" className="testcase-form">
        <input type="hidden" name="status" value="draft" />
        <TestCaseFields prefix="" values={values} errors={errors} />
        <DialogActions>
          <Link href={list} className="btn btn-secondary" data-testid="btn-cancel">
            キャンセル
          </Link>
          <button type="submit" className="btn btn-primary" data-testid="btn-create">
            作成
          </button>
        </DialogActions>
      </ValidatedForm>
    </PageFrame>
  );
}

import { Link } from '@void/react';
import { Pill, StatusPill } from '../../../../src/ui/components/badges';
import { CreateGuide } from '../../../../src/ui/components/create-guide';
import { ValidatedForm, useFieldErrors } from '../../../../src/ui/components/fields';
import { PageFrame, PageHead } from '../../../../src/ui/components/frame';
import { TestCaseFields } from '../../../../src/ui/components/testcase-fields';
import { projectUrls } from '../../../../src/ui/urls';
import type { Props } from './new.server';

const FORM_ID = 'testcase-create';

/**
 * S-09 (docs/design/juice/c4-create-b.html): the form left and the 記述ガイド right (≥ 1101px), the guide
 * folded above the form below that (one element, create-guide.tsx). 作成 / キャンセル sit in the heading
 * and under the form; the heading's 作成 submits the same form (`form` attribute), has its own testid
 * (`btn-create` stays unique) and is a secondary button: the black primary is the one under the form
 * (one primary per screen, I-44; the heading copy saves scrolling past a form taller than the screen).
 */
export default function NewTestCase({ project, values, overlap }: Props) {
  const errors = useFieldErrors();
  const list = projectUrls(project.id).testcases;
  return (
    <PageFrame
      project={project}
      breadcrumb={[
        { label: 'プロジェクト', href: '/projects' },
        { label: project.name, href: list },
        { label: 'テストケース', href: list },
        { label: '手動作成' },
      ]}
      head={
        <PageHead
          title="テストケースを手動作成"
          titleTestId="page-title"
          meta={
            <span className="create-head-pills">
              <Pill tone="human">手動</Pill>
              <StatusPill status="draft" />
            </span>
          }
          description="エージェントが観測していない仕様や境界条件を、手動でテストケースとして登録します。draft（下書き）として登録され、レビュー後に承認できます。"
          actions={
            <div className="create-head-actions">
              <Link href={list} className="btn btn-secondary" data-testid="btn-cancel-head">
                キャンセル
              </Link>
              <button type="submit" form={FORM_ID} className="btn btn-secondary" data-testid="btn-create-head">
                作成
              </button>
            </div>
          }
        />
      }
    >
      <div className="section testcase-form-page create-workspace">
        <div className="create-main">
          {errors.form && (
            <div className="banner banner-error form-banner" role="alert" data-testid="form-error">
              {errors.form}
            </div>
          )}
          <ValidatedForm action="?create" id={FORM_ID} testId="testcase-create-form" className="form-stack">
            <input type="hidden" name="status" value="draft" />
            <TestCaseFields prefix="" values={values} errors={errors} />
            <div className="form-actions">
              <Link href={list} className="btn btn-secondary" data-testid="btn-cancel">
                キャンセル
              </Link>
              <button type="submit" className="btn btn-primary" data-testid="btn-create">
                作成
              </button>
            </div>
          </ValidatedForm>
        </div>
        {/* After the form in document order (Tab follows the wide layout); stacked, the grid shows it above. */}
        <CreateGuide projectId={project.id} overlap={overlap} />
      </div>
    </PageFrame>
  );
}

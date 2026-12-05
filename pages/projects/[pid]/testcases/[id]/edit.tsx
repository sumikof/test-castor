import { Link } from '@void/react';
import { Dialog, DialogActions } from '../../../../../src/ui/components/dialog';
import { ValidatedForm, useFieldErrors } from '../../../../../src/ui/components/fields';
import { BasicInfoView, DetailShell } from '../../../../../src/ui/components/testcase-detail';
import { TestCaseFields } from '../../../../../src/ui/components/testcase-fields';
import { testCaseUrls } from '../../../../../src/ui/urls';
import type { Props } from './edit.server';

export default function EditTestCase({ project, tc, warn, values, conflict }: Props) {
  const errors = useFieldErrors();
  const urls = testCaseUrls(project.id, tc.id);
  const editUrl = tc.ownership === 'machine' ? (`${urls.edit}?confirmed=1` as const) : urls.edit;
  if (warn) {
    return (
      <DetailShell
        project={project}
        tc={tc}
        activeTab={null}
        dialog={
          <Dialog
            testId="machine-warning-dialog"
            overlayTestId="dialog-machine-warning"
            title="編集の確認"
            closeHref={urls.detail}
          >
            <p data-testid="machine-warning-text">
              ⚠ このテストケースは現在 Discovery が自動管理しています。編集すると以後 Discovery による自動更新が停止し、
              コード側の変化は drift として検知されるようになります。
            </p>
            <DialogActions>
              <Link href={urls.detail} className="btn btn-secondary" data-testid="machine-warning-btn-cancel">
                キャンセル
              </Link>
              <Link href={editUrl} className="btn btn-primary" data-testid="machine-warning-btn-continue">
                編集を続ける
              </Link>
            </DialogActions>
          </Dialog>
        }
      >
        <BasicInfoView tc={tc} />
      </DetailShell>
    );
  }
  return (
    <DetailShell project={project} tc={tc} activeTab={null}>
      <div data-testid="testcase-edit-mode">
        <h2 className="visually-hidden">テストケースの編集</h2>
        {errors.form && (
          <div className="alert alert-error" role="alert" data-testid="edit-form-error">
            {errors.form}
          </div>
        )}
        {conflict && (
          <div className="alert alert-error" role="alert" data-testid="occ-conflict-banner">
            他のユーザーが先に更新しました。最新の内容を確認してください。{' '}
            <Link href={editUrl} className="btn btn-secondary" data-testid="btn-reload-latest">
              最新の内容を読み込む
            </Link>
          </div>
        )}
        {/* Keyed by version and conflict: a reload (client navigation) re-creates the uncontrolled fields. */}
        <ValidatedForm key={`${tc.version}:${String(conflict)}`} action="?save" testId="testcase-edit-form">
          <input type="hidden" name="version" value={tc.version} />
          <p data-testid="edit-display-version">バージョン: {tc.version}</p>
          <TestCaseFields prefix="edit-" values={values} errors={errors} />
          <DialogActions>
            <Link href={urls.detail} className="btn btn-secondary" data-testid="edit-btn-cancel">
              キャンセル
            </Link>
            <button type="submit" className="btn btn-primary" data-testid="edit-btn-save">
              保存
            </button>
          </DialogActions>
        </ValidatedForm>
      </div>
    </DetailShell>
  );
}

import { Link } from '@void/react';
import { Dialog, DialogActions } from '../../../../../src/ui/components/dialog';
import { ValidatedForm, useFieldErrors } from '../../../../../src/ui/components/fields';
import { PageFrame, PageHead } from '../../../../../src/ui/components/frame';
import {
  BasicInfoView,
  DetailShell,
  detailUrls,
  testCaseBreadcrumb,
} from '../../../../../src/ui/components/testcase-detail';
import { TestCaseFields } from '../../../../../src/ui/components/testcase-fields';
import { ReferencePane } from '../../../../../src/ui/components/testcase-ref-pane';
import { Fingerprint } from '../../../../../src/ui/components/fingerprint';
import { RelativeTime } from '../../../../../src/ui/components/time';
import { changedFieldLabels } from '../../../../../src/ui/scenario-lines';
import { withContext } from '../../../../../src/ui/testcase-list';
import { testCaseUrls } from '../../../../../src/ui/urls';
import type { Props } from './edit.server';

/** The reference pane's fold: the target of the stacked layout's 「参照ペインへ移動」 skip link (I-42). */
const REF_FOLD_ID = 'ref-pane';

export default function EditTestCase(props: Props) {
  const { project, tc, warn, values, conflict, from, prefill, observation, now } = props;
  const errors = useFieldErrors();
  const urls = detailUrls(tc, from);
  const editBase = testCaseUrls(project.id, tc.id).edit;
  // Reload / continue links keep the queue and the prefill; a machine-owned case skips its warning.
  const editQuery = new URLSearchParams([
    ...(tc.ownership === 'machine' ? [['confirmed', '1']] : []),
    ...(prefill ? [['prefill', 'observed']] : []),
  ]).toString();
  const editUrl = withContext(editQuery === '' ? editBase : (`${editBase}?${editQuery}` as const), from);
  // Cancel goes back where 「観測を基に編集」 came from (the Diff tab), else to the case.
  const back = prefill ? urls.tab('diff') : urls.detail;
  if (warn) {
    return (
      <DetailShell
        project={project}
        tc={tc}
        activeTab="basic-info"
        from={from}
        dialog={
          <Dialog
            testId="machine-warning-dialog"
            overlayTestId="dialog-machine-warning"
            title="編集の確認"
            closeHref={urls.detail}
          >
            <p data-testid="machine-warning-text">
              このテストケースは現在 {tc.mirrorOrigin ?? 'エージェント'} が自動管理しています（所有: machine）。
              編集すると以後 {tc.mirrorOrigin ?? 'エージェント'} による自動更新が停止し、コード側の変化は drift
              として検知されるようになります。
            </p>
            <ul className="dialog-list">
              <li>保存すると所有権が human に変わります</li>
              <li>キャンセルすれば何も変わりません</li>
            </ul>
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
  const changed = observation ? changedFieldLabels(observation.diff) : [];
  const description = prefill ? (
    <>
      {observation?.origin ?? 'エージェント'} の最新の観測（
      {observation ? <RelativeTime at={observation.observedAt} now={now} titleLabel="観測" /> : '—'}・fingerprint{' '}
      <Fingerprint value={observation?.fingerprint ?? null} />
      ）を Given / When / Then / パラメータに入れています
      {changed.length > 0 ? `（現在の仕様と異なる項目: ${changed.join('・')}）` : ''}
      。参照ペインで現在の仕様と見比べて調整してください。「保存して drift を解消」は保存と同時にこの観測の fingerprint
      を採用します（「保存」だけなら drift は残ります）。
    </>
  ) : tc.ownership === 'machine' ? (
    '保存すると所有権が machine から human に変わり、自動更新が停止します。'
  ) : tc.drift ? (
    '保存すると新しいバージョンとして記録されます。「保存」だけでは drift は残ります。参照ペインの最新の観測を確認済みなら「保存して drift を解消」で同時に解消できます。'
  ) : (
    '保存すると新しいバージョンとして記録されます。'
  );
  return (
    <PageFrame
      project={project}
      breadcrumb={testCaseBreadcrumb(project, tc, prefill ? '観測を基に編集' : '編集', from)}
      head={
        <PageHead
          title={prefill ? '観測を基に編集' : 'テストケースの編集'}
          meta={
            <>
              <span data-testid="edit-display-version">バージョン {tc.version}</span>
              {prefill && (
                <span className="marker marker-drift" data-testid="edit-prefill-marker">
                  観測値で事前入力済
                </span>
              )}
            </>
          }
          description={description}
        />
      }
    >
      <div className="section testcase-form-page edit-workspace" data-testid="testcase-edit-mode">
        {/* The form comes first in the document, as on wide screens where the reference pane is its right
            column, so Tab follows the visual order (I-42, WCAG 2.4.3). Stacked (≤ 1100px) the grid moves
            the pane above the form, foldable so the form is one tap away (c3-design #3); there the form's
            first Tab stop is a skip link to the pane (hidden until focused, not rendered on wide screens). */}
        <div className="edit-workspace-main">
          <a className="skip-link skip-to-ref" href={`#${REF_FOLD_ID}`} data-testid="skip-to-ref-pane">
            参照ペインへ移動
          </a>
          {conflict && (
            <div className="banner banner-error form-banner" role="alert" data-testid="occ-conflict-banner">
              <span className="banner-body">
                <span className="dot" aria-hidden="true" />
                <span>
                  他のユーザーが先に更新しました。最新の内容を確認してください。入力中の内容は下のフォームに残っています。
                </span>
              </span>
              <span className="banner-actions">
                <Link href={editUrl} className="btn btn-secondary" data-testid="btn-reload-latest">
                  最新の内容を読み込む
                </Link>
              </span>
            </div>
          )}
          {errors.form && (
            <div className="banner banner-error form-banner" role="alert" data-testid="edit-form-error">
              {errors.form}
            </div>
          )}
          {/* Keyed by version, conflict and observation: a reload (client navigation) or a refill from a
              newer observation (I-36) re-creates the uncontrolled fields. */}
          <ValidatedForm
            key={`${tc.version}:${String(conflict)}:${String(prefill)}:${observation?.id ?? ''}`}
            action="?save"
            testId="testcase-edit-form"
            className="form-stack"
          >
            <input type="hidden" name="version" value={tc.version} />
            {from !== '' && <input type="hidden" name="from" value={from} />}
            {prefill && <input type="hidden" name="prefill" value="observed" />}
            {/* I-29: the observation shown in the reference pane; 「保存して drift を解消」 accepts exactly this one. */}
            {observation && <input type="hidden" name="observation" value={observation.id} />}
            {/* I-36: Enter in a field (implicit submission) sends the form's first submit button. When
                「保存して drift を解消」 is the visual primary (prefilled from the observation) it is that
                one, out of sight and out of the tab order; the visible buttons keep their order. */}
            {observation && prefill && (
              <button
                type="submit"
                name="resolve"
                value="observed"
                className="visually-hidden"
                tabIndex={-1}
                aria-hidden="true"
              >
                保存して drift を解消
              </button>
            )}
            <TestCaseFields prefix="edit-" values={values} errors={errors} />
            <div className="form-actions">
              <Link href={back} className="btn btn-secondary" data-testid="edit-btn-cancel">
                キャンセル
              </Link>
              <button
                type="submit"
                className={observation && prefill ? 'btn btn-secondary' : 'btn btn-primary'}
                data-testid="edit-btn-save"
              >
                保存
              </button>
              {observation && (
                <button
                  type="submit"
                  name="resolve"
                  value="observed"
                  className={prefill ? 'btn btn-primary' : 'btn btn-secondary'}
                  data-testid="edit-btn-save-resolve"
                >
                  保存して drift を解消
                </button>
              )}
            </div>
          </ValidatedForm>
        </div>
        <details className="ref-fold" id={REF_FOLD_ID} open>
          <summary className="ref-fold-summary">
            参照ペイン（{observation ? '現在の仕様 / 最新の観測' : '現在の仕様'}）
          </summary>
          <ReferencePane
            current={{ given: tc.given, when: tc.when, then: tc.then, parameters: tc.parameters }}
            version={tc.version}
            fingerprint={tc.fingerprint}
            observation={observation}
            initial={prefill ? 'current' : 'observed'}
            now={now}
          />
        </details>
      </div>
    </PageFrame>
  );
}

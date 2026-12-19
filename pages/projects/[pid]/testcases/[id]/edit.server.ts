import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { editFormPatch } from '../../../../../src/domain/testcase-edit';
import { patchTestCaseInput } from '../../../../../src/schemas/testcases';
import { historyActor } from '../../../../../src/server/auth/guards';
import { now } from '../../../../../src/server/clock';
import { updateAndAcceptObservation, updateTestCase } from '../../../../../src/server/testcases';
import { formString, formState, readForm, setQueryFlash } from '../../../../../src/ui/server/page';
import type { FormState } from '../../../../../src/ui/server/page';
import {
  contextOf,
  loadDriftObservation,
  nextInQueue,
  queueStepUrl,
  requirePageTestCase,
  reviewedObservationOf,
} from '../../../../../src/ui/server/testcase';
import {
  addParamRowValues,
  editFormValues,
  issuesToErrors,
  parseFormBody,
  toFormValues,
  validateForm,
  withObservedScenario,
} from '../../../../../src/ui/testcase-form';
import type { TestCaseFormValues } from '../../../../../src/ui/testcase-form';
import { listContext, parseListContext, withContext } from '../../../../../src/ui/testcase-list';
import { testCaseUrls } from '../../../../../src/ui/urls';

/**
 * What a failed save leaves for the re-render: the user's values, whether the version was stale, and
 * the page's own query (the form posts to `?save`, which drops `from` and `prefill`).
 */
interface EditState {
  values: TestCaseFormValues;
  conflict: boolean;
  from: string;
  prefill: boolean;
  /**
   * The observation the form was filled from was superseded (`observation_changed`): refill Given /
   * When / Then / parameters from the latest one, so the fields and the pinned observation id agree.
   */
  refill?: boolean;
}

const form: FormState<EditState> = formState();

export type Props = InferProps<typeof loader>;

/** `?prefill=observed`: 「観測を基に編集」 from the Diff tab (I-08). */
const PREFILL_OBSERVED = 'observed';

/** The submitter of 「保存して drift を解消」 (I-29): `resolve=observed`; plain 「保存」 sends no `resolve`. */
const RESOLVE_OBSERVED = 'observed';

/**
 * S-11 edit (editor and up). A machine-owned test case first shows the ownership warning
 * (`?confirmed=1` continues). A stale save (OCC) re-renders with a banner, the user's values and the
 * latest version, so the user can re-apply or reload. `?from=` keeps the review queue (breadcrumb,
 * cancel, the redirect after saving). With a drift the reference pane shows the latest observation
 * next to the current spec (I-15), and `?prefill=observed` fills the form's Given / When / Then /
 * parameters from it (I-08); the other fields stay as stored. With a drift the form also offers
 * 「保存して drift を解消」 (I-29): the save and the acceptance of the observation shown in the pane
 * (pinned by a hidden id) in one write, like 「観測内容を採用」 (I-27).
 */
export const loader = defineHandler(async (c) => {
  const { project, tc } = await requirePageTestCase(c, 'testcase.write');
  setQueryFlash(c);
  const state = form.get(c);
  const from = state?.from ?? contextOf(c);
  const warn = tc.ownership === 'machine' && c.req.query('confirmed') !== '1' && !state;
  const latest = await loadDriftObservation(tc);
  const prefill = latest !== null && (state?.prefill ?? c.req.query('prefill') === PREFILL_OBSERVED);
  const prefilled = prefill && latest ? withObservedScenario(toFormValues(tc), latest.scenario) : toFormValues(tc);
  // I-36 (c3-tech #5): after 「新しい観測が届いた」 the prefilled fields follow the new observation (the
  // hidden `observation` does too), the user's other fields stay.
  const values =
    state?.refill && prefill && latest
      ? withObservedScenario(state.values, latest.scenario)
      : (state?.values ?? prefilled);
  return {
    project,
    tc,
    warn,
    values,
    conflict: state?.conflict ?? false,
    from,
    prefill,
    observation: latest,
    now: now(),
  };
});

export const head = defineHead<Props>((_c, props) => ({ title: props.tc.title }));

export const actions = {
  save: defineHandler(async (c) => {
    const { user, project, tc } = await requirePageTestCase(c, 'testcase.write');
    const body = await readForm(c);
    const from = listContext(parseListContext(formString(body, 'from')));
    const prefill = formString(body, 'prefill') === PREFILL_OBSERVED;
    const keep = { from, prefill };
    // No-JavaScript 「行を追加」: re-render with one more empty parameter row, without saving.
    const withRow = addParamRowValues(body);
    if (withRow) {
      form.set(c, { values: withRow, conflict: false, ...keep } satisfies EditState);
      return undefined;
    }
    // Rows the form was filled with are kept as they were (B-08), the observation's included.
    const observed = prefill ? ((await loadDriftObservation(tc))?.scenario.parameters ?? []) : [];
    const originals = [...(tc.parameters ?? []), ...observed];
    const values = parseFormBody(body);
    const errors = validateForm(values, originals);
    if (Object.keys(errors).length > 0) {
      form.fail(c, errors, { values, conflict: false, ...keep } satisfies EditState);
    }
    // B-08: only what the user changed is written (an unedited save is a no-op).
    const patch = editFormPatch(tc, editFormValues(values, tc, originals));
    const parsed = patchTestCaseInput.safeParse(patch);
    if (!parsed.success) {
      form.fail(c, issuesToErrors(parsed.error.issues), { values, conflict: false, ...keep } satisfies EditState);
    }
    const actor = historyActor({ kind: 'user', user });
    const urls = testCaseUrls(project.id, tc.id);
    if (formString(body, 'resolve') === RESOLVE_OBSERVED) {
      // I-29: save + accept the reviewed observation atomically; on success the queue continues as
      // after 「観測内容を採用」. Nothing is written when the case or its latest observation changed.
      const resolved = await updateAndAcceptObservation(project.id, tc.id, actor, reviewedObservationOf(body), patch);
      if (resolved.kind === 'ok') {
        const next = await nextInQueue(resolved.testCase, from);
        return next === null
          ? c.redirect(withContext(`${urls.detail}?flash=testcase_updated_drift_accepted`, from), 303)
          : c.redirect(queueStepUrl(project.id, from, next, 'testcase_updated_drift_accepted'), 303);
      }
      if (resolved.kind === 'not_found') {
        return c.redirect(withContext(urls.detail, from), 303);
      }
      if (resolved.kind === 'invalid_transition') {
        form.fail(c, { form: 'この操作は許可されていません' }, {
          values,
          conflict: false,
          ...keep,
        } satisfies EditState);
      }
      if (resolved.kind === 'observation_changed') {
        form.fail(
          c,
          {
            form: prefill
              ? '確認した後に新しい観測が届いたため、保存していません。Given / When / Then / パラメータを最新の観測で入れ直しました。参照ペインで確認してから保存してください'
              : '確認した後に新しい観測が届いたため、保存していません。参照ペインで最新の観測を確認してください',
          },
          { values, conflict: false, ...keep, refill: prefill } satisfies EditState,
        );
      }
      // conflict / no_drift: the case changed since the page was opened (another save, or its drift resolved).
      form.set(c, { values, conflict: true, ...keep } satisfies EditState);
      return undefined;
    }
    const version = Number(formString(body, 'version'));
    const result = await updateTestCase(project.id, tc.id, actor, Number.isInteger(version) ? version : -1, patch);
    if (result.kind === 'conflict') {
      form.set(c, { values, conflict: true, ...keep } satisfies EditState);
      return undefined;
    }
    if (result.kind === 'invalid_transition') {
      form.fail(c, { form: 'この操作は許可されていません' }, { values, conflict: false, ...keep } satisfies EditState);
    }
    if (result.kind === 'not_found') {
      return c.redirect(withContext(urls.detail, from), 303);
    }
    const transitioned = tc.ownership === 'machine' && result.testCase.ownership === 'human';
    const flash = transitioned ? 'testcase_ownership_transitioned' : 'testcase_updated';
    // A save does not resolve a drift (only 「drift を解消」 / 「観測内容を採用」 do): a drifted case
    // lands on its Diff tab, where that step is offered. Otherwise back to the case, queue kept.
    const target = result.testCase.drift ? urls.tab('diff') : urls.detail;
    const sep = target.includes('?') ? '&' : '?';
    return c.redirect(withContext(`${target}${sep}flash=${flash}`, from), 303);
  }),
};

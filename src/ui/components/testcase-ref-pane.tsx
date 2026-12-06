// S-11 reference pane (I-15, docs/design/juice/c2-drift.html .ref-pane): the current spec beside the
// edit form, and with a drift also the latest observation, switched by a segmented control. The switch
// is two radio buttons in a fieldset (group name for screen readers, I-33) and CSS (`:has(:checked)`), so
// it works without JavaScript; the radios are outside the edit form and never submitted. Fields that differ between the two are marked, and so are their
// differing lines.
import { useId } from 'react';
import type { Scenario } from '../../domain/diff';
import type { DiffRow } from '../../domain/line-diff';
import {
  SCENARIO_FIELDS,
  SCENARIO_FIELD_LABEL,
  UNCHANGED_LABEL,
  collapsedLinesText,
  diffWindow,
  fieldDiff,
  scenarioLines,
} from '../scenario-lines';
import type { ScenarioChanges, ScenarioField } from '../scenario-lines';
import { Pill } from './badges';
import { Fingerprint } from './fingerprint';
import { RelativeTime } from './time';

export interface RefObservation {
  origin: string;
  observedAt: number;
  fingerprint: string;
  scenario: Scenario;
  /** Fields the structured diff marks as changed. */
  diff: ScenarioChanges;
}

type Side = 'current' | 'observed';

type SideLine = { kind: 'line'; text: string; changed: boolean } | { kind: 'gap'; count: number };

/** One side's drawn lines and the count of its lines cut off (null: none). */
interface SideView {
  lines: Array<SideLine>;
  rest: { lines: number; changed: number } | null;
}

/**
 * The lines of one side as drawn, each marked when it is not on the other side (a del / add row of the
 * diff). Like the Diff tab (I-36) the rows are windowed on the diff of both sides (changes with their
 * context, long unchanged runs as one gap line, at most `DIFF_MAX_ROWS` rows), so a maximum-length
 * field stays light; the form beside the pane holds the full text. `rest` counts this side's lines cut off.
 */
function sideLines(rows: ReadonlyArray<DiffRow>, side: Side): SideView {
  const own = side === 'current' ? 'del' : 'add';
  const { items, rest } = diffWindow(rows);
  const lines = items.flatMap((item): Array<SideLine> =>
    item.kind === 'gap'
      ? [item]
      : item.kind === 'ctx' || item.kind === own
        ? [{ kind: 'line', text: item.text, changed: item.kind !== 'ctx' }]
        : [],
  );
  if (!rest) {
    return { lines, rest: null };
  }
  const changed = side === 'current' ? rest.dels : rest.adds;
  const context = rest.rows - rest.dels - rest.adds;
  return { lines, rest: context + changed > 0 ? { lines: context + changed, changed } : null };
}

function RefBlock(props: {
  field: ScenarioField;
  side: Side;
  scenario: Scenario;
  /** The field's line diff from the current spec to the observation (null: no observation). */
  rows: ReadonlyArray<DiffRow> | null;
  changed: boolean | null;
}) {
  const { field, side, scenario, rows, changed } = props;
  const { lines, rest } = sideLines(
    rows ?? scenarioLines(scenario, field).map((text): DiffRow => ({ kind: 'ctx', text })),
    side,
  );
  return (
    <div className={changed ? 'ref-block is-changed' : 'ref-block'} data-testid={`ref-${side}-${field}`}>
      <div className="ref-block-head">
        <span>{SCENARIO_FIELD_LABEL[field]}</span>
        {changed !== null && (
          <span className={changed ? 'diff-tag is-changed' : 'diff-tag'}>{changed ? '差分あり' : UNCHANGED_LABEL}</span>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="ref-block-body muted">（なし）</p>
      ) : (
        <ul className="ref-block-body ref-list">
          {lines.map((line, i) =>
            line.kind === 'gap' ? (
              <li key={i} className="is-gap">
                ⋯ {collapsedLinesText(line.count)}
              </li>
            ) : (
              <li key={i} className={line.changed ? `is-${side}` : undefined}>
                {line.changed && (
                  <span className="visually-hidden">
                    {side === 'current' ? '観測と異なる行: ' : '仕様と異なる行: '}
                  </span>
                )}
                {line.text}
              </li>
            ),
          )}
        </ul>
      )}
      {rest && (
        <p className="ref-rest" data-testid="ref-rest">
          残り {rest.lines} 行{rest.changed > 0 ? `（うち差分 ${rest.changed} 行）` : ''}は省略しています
        </p>
      )}
    </div>
  );
}

/** Each field's line diff (current spec → observation), computed once per render for both panels (I-26). */
type FieldRows = Record<ScenarioField, ReadonlyArray<DiffRow>>;

function RefPanel(props: {
  side: Side;
  scenario: Scenario;
  rows: FieldRows | null;
  diff: RefObservation['diff'] | null;
}) {
  return (
    <div className={`ref-panel ref-panel-${props.side}`} data-testid={`ref-panel-${props.side}`}>
      {SCENARIO_FIELDS.map((field) => (
        <RefBlock
          key={field}
          field={field}
          side={props.side}
          scenario={props.scenario}
          rows={props.rows ? props.rows[field] : null}
          changed={props.diff ? props.diff[field] !== undefined : null}
        />
      ))}
    </div>
  );
}

/**
 * The pane. `current` is the stored spec (version `version`); `observation` the latest observation of
 * a drift (null: only the current spec, no switch). `initial` is the side shown first: the one the form
 * does not already hold.
 */
export function ReferencePane(props: {
  current: Scenario;
  version: number;
  fingerprint: string | null;
  observation: RefObservation | null;
  initial: Side;
  now: number;
}) {
  const name = useId();
  const { current, observation } = props;
  if (!observation) {
    return (
      <aside className="ref-pane" aria-label="参照: 現在の仕様" data-testid="edit-reference-pane">
        <div className="ref-pane-head">
          <div className="ref-pane-kicker">
            <span>参照（読み取り専用）</span>
            <span className="tabular">現在の仕様 v{props.version}</span>
          </div>
        </div>
        {/* The body scrolls on its own (sticky pane, or capped when stacked): a focusable, labelled region
            so it can be scrolled from the keyboard (I-42, WCAG 2.1.1). */}
        <div className="ref-pane-body" tabIndex={0} role="region" aria-label="参照の本文（現在の仕様）">
          <RefPanel side="current" scenario={current} rows={null} diff={null} />
        </div>
      </aside>
    );
  }
  const rows: FieldRows = {
    given: fieldDiff(current, observation.scenario, 'given'),
    when: fieldDiff(current, observation.scenario, 'when'),
    then: fieldDiff(current, observation.scenario, 'then'),
    parameters: fieldDiff(current, observation.scenario, 'parameters'),
  };
  return (
    <aside className="ref-pane has-switch" aria-label="参照ペイン" data-testid="edit-reference-pane">
      <div className="ref-pane-head">
        <div className="ref-pane-kicker">
          <span>参照（読み取り専用）</span>
          <span className="ref-pane-fp">
            fingerprint <Fingerprint value={props.fingerprint} />
            <span aria-hidden="true"> → </span>
            <span className="visually-hidden">から</span>
            <Fingerprint value={observation.fingerprint} />
          </span>
        </div>
        {/* The checked radio styles its tab and shows its panel (`.ref-pane:has(.ref-view-…:checked)`). */}
        <fieldset className="ref-tabs">
          <legend className="visually-hidden">参照する内容</legend>
          <input
            type="radio"
            className="ref-view ref-view-current visually-hidden"
            name={name}
            id={`${name}-current`}
            defaultChecked={props.initial === 'current'}
            data-testid="ref-tab-current"
          />
          <label htmlFor={`${name}-current`} className="ref-tab ref-tab-current">
            現在の仕様
            <span className="ref-tab-note tabular">v{props.version}</span>
          </label>
          <input
            type="radio"
            className="ref-view ref-view-observed visually-hidden"
            name={name}
            id={`${name}-observed`}
            defaultChecked={props.initial === 'observed'}
            data-testid="ref-tab-observed"
          />
          <label htmlFor={`${name}-observed`} className="ref-tab ref-tab-observed">
            最新の観測
            <Pill tone="agent">{observation.origin}</Pill>
          </label>
        </fieldset>
      </div>
      {/* Focusable and labelled so its scroll works from the keyboard (I-42, see above). */}
      <div className="ref-pane-body" tabIndex={0} role="region" aria-label="参照の本文">
        <RefPanel side="current" scenario={current} rows={rows} diff={observation.diff} />
        <div className="ref-panel-observed-wrap">
          <p className="ref-pane-note">
            観測時刻: <RelativeTime at={observation.observedAt} now={props.now} />
          </p>
          <RefPanel side="observed" scenario={observation.scenario} rows={rows} diff={observation.diff} />
        </div>
      </div>
    </aside>
  );
}

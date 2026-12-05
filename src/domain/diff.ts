// Structured diff between the canonical test case and its latest observation (feature-inventory §1.2 E27).
import { jsonDeepEqual } from './json';
import type { FieldChange, ParamRow } from './testcase-rules';

export interface Scenario {
  given: string;
  when: string;
  then: string;
  parameters: Array<ParamRow> | null;
}

/** Changed fields only: given/when/then compared as strings, parameters as JSON values. */
export function structuredDiff(canonical: Scenario, observed: Scenario): Partial<Record<keyof Scenario, FieldChange>> {
  const diff: Partial<Record<keyof Scenario, FieldChange>> = {};
  for (const field of ['given', 'when', 'then'] as const) {
    if (canonical[field] !== observed[field]) {
      diff[field] = { before: canonical[field], after: observed[field] };
    }
  }
  if (!jsonDeepEqual(canonical.parameters, observed.parameters)) {
    diff.parameters = { before: canonical.parameters, after: observed.parameters };
  }
  return diff;
}

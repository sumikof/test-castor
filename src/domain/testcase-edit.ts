// B-08 (SC-13): the edit form (S-11) saves losslessly. Turns the submitted form into a PATCH that
// leaves out what the user did not change, so a save without edits is a no-op (no version bump, no
// history, no machine → human transition).
import { jsonDeepEqual } from './json';
import type { JsonObject, JsonValue } from './json';
import type { HumanFields, HumanPatch, ParamRow } from './testcase-rules';

/** What the edit form submits: the human-owned columns, with `tags` instead of the whole metadata. */
export interface EditFormValues extends Omit<HumanFields, 'metadata'> {
  tags: Array<string>;
}

function tagsOf(metadata: JsonObject | null): JsonValue {
  return metadata?.tags ?? [];
}

function isEmpty(parameters: ReadonlyArray<ParamRow> | null): boolean {
  return parameters === null || parameters.length === 0;
}

/**
 * The PATCH for a form save. `parameters`: `[]` and `null` count as equal. `metadata`: only `tags`
 * comes from the form; every other key of the stored metadata is kept, and unchanged tags leave
 * metadata out entirely.
 */
export function editFormPatch(current: HumanFields, form: EditFormValues): HumanPatch {
  const { tags, ...fields } = form;
  const patch: HumanPatch = { ...fields };
  if (isEmpty(form.parameters) && isEmpty(current.parameters)) {
    delete patch.parameters;
  }
  if (!jsonDeepEqual(tagsOf(current.metadata), tags)) {
    patch.metadata = { ...current.metadata, tags };
  }
  return patch;
}

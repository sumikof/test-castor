/** Any value `JSON.parse` can produce. */
export type JsonValue = string | number | boolean | null | Array<JsonValue> | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}

/**
 * Deep equality of JSON values: object key order is ignored, array element order matters.
 * Used for PATCH change detection and the structured diff (feature-inventory §1.2 E21, E27).
 */
export function jsonDeepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => jsonDeepEqual(v, b[i]));
  }
  const aEntries = Object.entries(a);
  const bMap = new Map(Object.entries(b));
  return aEntries.length === bMap.size && aEntries.every(([k, v]) => bMap.has(k) && jsonDeepEqual(v, bMap.get(k)));
}

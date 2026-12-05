// Gherkin view of a test case (feature-inventory §3.5). The API (`?format=gherkin`) and the S-13 screen
// (display and copy text) derive everything from these functions, so they cannot drift apart (B-15).
import type { ParamRow } from './testcase-rules';

export interface GherkinInput {
  title: string;
  target: string | null;
  given: string;
  when: string;
  then: string;
  parameters: Array<ParamRow> | null;
}

/** Ranges rendered two columns wide (CJK, Hangul, full-width forms) for table alignment. */
const WIDE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x11_00, 0x11_5f],
  [0x2e_80, 0xa4_cf],
  [0xac_00, 0xd7_a3],
  [0xf9_00, 0xfa_ff],
  [0xff_00, 0xff_60],
  [0xff_e0, 0xff_e6],
  [0x2_00_00, 0x3_ff_fd],
];

function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    width += WIDE_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi) ? 2 : 1;
  }
  return width;
}

function padDisplay(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - displayWidth(text)));
}

function cellText(value: unknown): string {
  if (value === undefined) {
    return '';
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function isPlainObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface ExamplesTable {
  header: Array<string>;
  rows: Array<Array<string>>;
}

/**
 * Columns: `name` (when any row has one), then the union of the `inputs` keys in order of appearance
 * (when inputs are objects) or a single raw `inputs` JSON column, then `expected`. Cells: strings raw,
 * other values as JSON.
 */
export function buildExamplesTable(parameters: ReadonlyArray<ParamRow>): ExamplesTable {
  const hasName = parameters.some((p) => p.name !== undefined);
  const inputKeys: Array<string> = [];
  for (const p of parameters) {
    if (isPlainObject(p.inputs)) {
      for (const key of Object.keys(p.inputs)) {
        if (!inputKeys.includes(key)) {
          inputKeys.push(key);
        }
      }
    }
  }
  const rawInputs = inputKeys.length === 0;
  const header = [...(hasName ? ['name'] : []), ...(rawInputs ? ['inputs'] : inputKeys), 'expected'];
  const rows = parameters.map((p) => {
    const inputs = isPlainObject(p.inputs) ? new Map(Object.entries(p.inputs)) : new Map<string, unknown>();
    const inputCells = rawInputs ? [cellText(p.inputs)] : inputKeys.map((key) => cellText(inputs.get(key)));
    return [...(hasName ? [p.name ?? ''] : []), ...inputCells, cellText(p.expected)];
  });
  return { header, rows };
}

/** Continuation lines of a multi-line step are indented 6 spaces (step indent 4 + 2, SC-22). */
function stepLine(keyword: string, text: string): string {
  return `    ${keyword} ${text.split('\n').join('\n      ')}`;
}

export interface GherkinLines {
  feature: string;
  scenario: string;
  isOutline: boolean;
  given: string;
  when: string;
  then: string;
}

/** Feature: target when not blank, else title. "Scenario Outline" when there is at least one parameter row. */
export function buildGherkinLines(tc: GherkinInput): GherkinLines {
  const feature = tc.target !== null && tc.target.trim() !== '' ? tc.target : tc.title;
  const isOutline = tc.parameters !== null && tc.parameters.length > 0;
  return {
    feature: `Feature: ${feature}`,
    scenario: `  ${isOutline ? 'Scenario Outline' : 'Scenario'}: ${tc.title}`,
    isOutline,
    given: stepLine('Given', tc.given),
    when: stepLine('When', tc.when),
    then: stepLine('Then', tc.then),
  };
}

/** Table lines aligned by display width, e.g. `      | a | b | expected |`. */
export function renderExamplesTable(table: ExamplesTable): Array<string> {
  const all = [table.header, ...table.rows];
  const widths = table.header.map((_, i) => Math.max(...all.map((row) => displayWidth(row[i] ?? ''))));
  return all.map((row) => `      | ${row.map((cell, i) => padDisplay(cell, widths[i] ?? 0)).join(' | ')} |`);
}

/** Lines joined with `\n`, no trailing newline. */
export function renderGherkin(tc: GherkinInput): string {
  const lines = buildGherkinLines(tc);
  const out = [lines.feature, '', lines.scenario, lines.given, lines.when, lines.then];
  if (lines.isOutline && tc.parameters) {
    out.push('', '    Examples:', ...renderExamplesTable(buildExamplesTable(tc.parameters)));
  }
  return out.join('\n');
}

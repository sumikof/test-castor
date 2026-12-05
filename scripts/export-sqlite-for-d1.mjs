#!/usr/bin/env node
// Exports the data of a legacy on-prem TMS SQLite file (TMS_DB_PATH) as plain INSERT statements that
// `void db execute --file` can apply to a D1 database that already has the db/migrations schema.
// See docs/data-migration.md.
//
//   node scripts/export-sqlite-for-d1.mjs <legacy.sqlite> <out.sql>
//
// - Tables are written parents first so D1's always-on foreign key checks pass.
// - Login sessions and the sync working tables are not exported (users sign in again; open sync
//   sessions are written as 'expired' so clients restart them).
// - D1 rejects SQL statements over 100 KB. A row whose INSERT would be longer is inserted with its
//   largest text values empty, and those values are then appended in chunks with UPDATE statements.
// - Fails if the source has a table this script does not know, so nothing is dropped silently.
// - Prints the exported row count per table as JSON on stdout.
import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const EXPORTED_TABLES = [
  'organizations',
  'users',
  'projects',
  'api_tokens',
  'test_cases',
  'test_case_identities',
  'test_case_observations',
  'test_case_history',
  'sync_sessions',
];
const SKIPPED_TABLES = new Set(['sessions', 'sync_seen', 'sync_staging']);
const MAX_STATEMENT_BYTES = 90_000;
const STATEMENT_OVERHEAD_BYTES = 1000;

const [source, output] = process.argv.slice(2);
if (!source || !output) {
  console.error('usage: node scripts/export-sqlite-for-d1.mjs <legacy.sqlite> <out.sql>');
  process.exit(2);
}

const quoteIdentifier = (name) => `"${name.replaceAll('"', '""')}"`;

const literal = (value) => {
  if (value === null) {
    return 'NULL';
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`cannot export non-finite number ${value}`);
    }
    return String(value);
  }
  if (typeof value === 'string') {
    return `'${value.replaceAll("'", "''")}'`;
  }
  if (ArrayBuffer.isView(value)) {
    return `X'${Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex')}'`;
  }
  throw new Error(`cannot export value of type ${typeof value}`);
};

const byteLength = (text) => Buffer.byteLength(text, 'utf8');

/** Splits a string on code point boundaries into parts whose SQL literals fit in `maxBytes`. */
const literalChunks = (text, maxBytes) => {
  const chunks = [];
  let current = '';
  let currentBytes = 0;
  for (const character of text) {
    const characterBytes = byteLength(character) * (character === "'" ? 2 : 1);
    if (currentBytes + characterBytes > maxBytes && current !== '') {
      chunks.push(current);
      current = '';
      currentBytes = 0;
    }
    current += character;
    currentBytes += characterBytes;
  }
  if (current !== '') {
    chunks.push(current);
  }
  return chunks;
};

/** INSERT for one row, plus UPDATE statements that append text values too long for one statement. */
const rowStatements = (table, columns, primaryKey, values) => {
  const columnList = columns.map(quoteIdentifier).join(', ');
  const literals = values.map(literal);
  const insert = () => `INSERT INTO ${quoteIdentifier(table)} (${columnList}) VALUES (${literals.join(', ')});`;
  const deferred = [];
  const bySizeDescending = columns
    .map((column, index) => index)
    .filter((index) => columns[index] !== primaryKey && typeof values[index] === 'string')
    .toSorted((left, right) => byteLength(literals[right]) - byteLength(literals[left]));
  for (const index of bySizeDescending) {
    if (byteLength(insert()) <= MAX_STATEMENT_BYTES) {
      break;
    }
    deferred.push(index);
    literals[index] = "''";
  }
  if (byteLength(insert()) > MAX_STATEMENT_BYTES) {
    throw new Error(`a row of ${table} does not fit in one statement even without its text values`);
  }
  const keyIndex = columns.indexOf(primaryKey);
  const where = `${quoteIdentifier(primaryKey)} = ${literal(values[keyIndex])}`;
  const updates = deferred.flatMap((index) => {
    const column = quoteIdentifier(columns[index]);
    const budget = MAX_STATEMENT_BYTES - STATEMENT_OVERHEAD_BYTES - byteLength(where);
    return literalChunks(values[index], budget).map(
      (chunk) => `UPDATE ${quoteIdentifier(table)} SET ${column} = ${column} || ${literal(chunk)} WHERE ${where};`,
    );
  });
  return [insert(), ...updates];
};

const database = new DatabaseSync(source, { readOnly: true });
database.exec('PRAGMA query_only = ON');

const sourceTables = database
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
  .all()
  .map((row) => String(row.name));
const unknown = sourceTables.filter((name) => !EXPORTED_TABLES.includes(name) && !SKIPPED_TABLES.has(name));
const missing = EXPORTED_TABLES.filter((name) => !sourceTables.includes(name));
if (unknown.length > 0 || missing.length > 0) {
  console.error(`unexpected source schema: unknown tables [${unknown}], missing tables [${missing}]`);
  process.exit(1);
}

const lines = [`-- TMS data export from ${source} at ${new Date().toISOString()}`];
const counts = {};
for (const table of EXPORTED_TABLES) {
  const tableInfo = database.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all();
  const columns = tableInfo.map((column) => String(column.name));
  const primaryKeys = tableInfo.filter((column) => Number(column.pk) > 0).map((column) => String(column.name));
  if (primaryKeys.length !== 1) {
    throw new Error(`${table} must have a single-column primary key`);
  }
  const columnList = columns.map(quoteIdentifier).join(', ');
  const select = database.prepare(`SELECT ${columnList} FROM ${quoteIdentifier(table)} ORDER BY rowid`);
  select.setReadBigInts(true);
  let count = 0;
  for (const row of select.iterate()) {
    const values = columns.map((column) =>
      table === 'sync_sessions' && column === 'status' && row[column] === 'active' ? 'expired' : row[column],
    );
    lines.push(...rowStatements(table, columns, primaryKeys[0], values));
    count += 1;
  }
  counts[table] = count;
}
database.close();

writeFileSync(output, `${lines.join('\n')}\n`);
console.log(JSON.stringify(counts));

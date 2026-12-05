import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

/** Module names that pull the DB or the Drizzle schema in (C2-04, C3-07). */
const NO_DB_PATHS = [
  { name: 'void/db', message: 'Must not import void/db here (C2-04).' },
  { name: 'void/env', message: 'Must not import void/env here (C2-04).' },
  { name: '@schema', message: 'Must not import the Drizzle schema here; use src/schemas/enums (C3-07).' },
  { name: 'drizzle-orm', message: 'Must not import drizzle-orm here (C3-07).' },
];

const CLIENT_PATHS = [{ name: 'zod', message: 'Client code must not import zod (C2-04).' }, ...NO_DB_PATHS];

const CLIENT_PATTERNS = [
  {
    group: ['zod/*', 'drizzle-orm/*', '**/server', '**/server/**', '**/*.server'],
    allowTypeImports: true,
    message: 'Client code must not import server modules (including *.server), zod or drizzle-orm (C2-04, C3-07).',
  },
  {
    group: ['**/schemas/*', '!**/schemas/limit-values', '!**/schemas/enums'],
    allowTypeImports: true,
    message: 'Client code may only import the zod-free schemas/limit-values and schemas/enums (C2-04).',
  },
];

/** `void` (handlers, db, env) and the Void React runtime: neither belongs in pure modules. */
const NO_VOID_PATTERNS = [
  {
    group: ['void', 'void/*', '@void/*', 'drizzle-orm/*'],
    allowTypeImports: true,
    message: 'src/domain and src/schemas must not import Void or Drizzle (CLAUDE.md, C3-07).',
  },
];

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...cloudflare.ignorePatterns,
    '**/dist/**',
    '**/.void/**',
    '**/.wrangler/**',
    '**/.cloudflare/**',
    'tests/regression/**',
  ],
  overrides: [
    {
      // HTML <meta charset> takes the canonical label "utf-8".
      files: ['void.config.ts'],
      rules: { 'unicorn/text-encoding-identifier-case': 'off' },
    },
    {
      // C3-08: all application logging goes through log() (CLAUDE.md); only log.ts writes to the
      // console. Elsewhere `no-console` (enabled by the shared config) stays an error.
      files: ['src/server/log.ts'],
      rules: { 'no-console': 'off' },
    },
    {
      // C2-04 / C3-07: client code (pages/**/*.tsx and src/ui/** except src/ui/server/**) must not
      // pull zod, the DB, env bindings, server modules (also a page's own `*.server` loader/actions
      // module) or the Drizzle schema into the browser bundle. Of src/schemas only the zod-free
      // constant modules are allowed. Type-only imports are erased at build time and stay allowed.
      files: ['pages/**/*.tsx', 'src/ui/**'],
      excludeFiles: ['src/ui/server/**'],
      rules: { 'no-restricted-imports': ['error', { paths: CLIENT_PATHS, patterns: CLIENT_PATTERNS }] },
    },
    {
      // src/domain is pure and imported by client code: the client rules plus no Void at all.
      files: ['src/domain/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          { paths: CLIENT_PATHS, patterns: [...CLIENT_PATTERNS, ...NO_VOID_PATTERNS] },
        ],
      },
    },
    {
      // C3-07: src/schemas (Zod contracts, importable from anywhere) must not import Void, the DB,
      // the Drizzle schema or server modules (CLAUDE.md). zod itself is allowed here.
      files: ['src/schemas/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: NO_DB_PATHS,
            patterns: [
              ...NO_VOID_PATTERNS,
              {
                group: ['**/server', '**/server/**', '**/*.server'],
                allowTypeImports: true,
                message: 'src/schemas must not import server modules (C3-07).',
              },
            ],
          },
        ],
      },
    },
    {
      // Operator command-line scripts report on stdout/stderr.
      files: ['scripts/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // Tests mock modules (`typeof import()`), build fixtures and assert on unknown values.
      files: ['tests/**'],
      rules: {
        'no-console': 'off',
        'import/no-namespace': 'off',
        'typescript/consistent-type-imports': 'off',
        'typescript/no-unsafe-type-assertion': 'off',
        'unicorn/consistent-function-scoping': 'off',
        '@nkzw/no-instanceof': 'off',
        'quality/no-unknown-returns': 'off',
        'quality/no-unsafe-dictionary-type': 'off',
        'quality/no-reflect-get': 'off',
        'quality/no-chained-type-assertions': 'off',
      },
    },
  ],
});

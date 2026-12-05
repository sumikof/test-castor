import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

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
      // Workers logging is console output (structured JSON lines); server code logs on purpose.
      files: ['middleware/**', 'routes/**', 'crons/**', 'durable-objects/**', 'src/server/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // C2-04: client code (pages/**/*.tsx, src/ui/** except src/ui/server/**, and src/domain/** which
      // they import) must not pull zod, the DB or env bindings, or server modules into the browser
      // bundle. Of src/schemas only the zod-free constant modules are allowed. Type-only imports are
      // erased at build time and stay allowed.
      files: ['pages/**/*.tsx', 'src/ui/**', 'src/domain/**'],
      excludeFiles: ['src/ui/server/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              { name: 'zod', message: 'Client code must not import zod (C2-04).' },
              { name: 'void/db', message: 'Client code must not import void/db (C2-04).' },
              { name: 'void/env', message: 'Client code must not import void/env (C2-04).' },
            ],
            patterns: [
              {
                group: ['zod/*', '**/server', '**/server/**'],
                allowTypeImports: true,
                message: 'Client code must not import server modules or zod (C2-04).',
              },
              {
                group: ['**/schemas/*', '!**/schemas/limit-values', '!**/schemas/enums'],
                allowTypeImports: true,
                message: 'Client code may only import the zod-free schemas/limit-values and schemas/enums (C2-04).',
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

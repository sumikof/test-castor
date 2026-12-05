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

import { defineConfig } from 'void/config';

export default defineConfig({
  routing: {
    typedRoutes: true,
    headers: {
      '/*': [
        'X-Content-Type-Options: nosniff',
        'Referrer-Policy: same-origin',
        'X-Frame-Options: DENY',
        'Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      ],
    },
  },
  head: {
    titleTemplate: '%s - TMS',
    htmlAttrs: { lang: 'ja' },
    meta: [{ charset: 'utf-8' }, { name: 'viewport', content: 'width=device-width, initial-scale=1' }],
  },
  worker: { compatibility_date: '2026-06-01' },
  cloudflare: {
    name: 'tms-web-service',
    // Traffic is declared here, not in the dashboard: from the second deploy on, `void deploy` refuses
    // to republish a Worker unless routes, workers_dev and preview_urls are all declared (an omitted
    // one means "keep what the dashboard has", which it cannot read back). Production is served on
    // workers.dev only, with no routes or custom domains. Per-version preview URLs stay off: they
    // would expose older or untested versions with the production D1 and secrets (docs/deployment.md §9.1).
    routes: [],
    workers_dev: true,
    preview_urls: false,
    d1_databases: [
      {
        binding: 'DB',
        database_name: 'tms',
        database_id: 'deb0549f-2f62-4cee-96f1-b196097638d9',
        migrations_dir: 'db/migrations',
        migrations_table: 'd1_migrations',
      },
    ],
  },
});

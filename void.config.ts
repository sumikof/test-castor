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
    d1_databases: [
      {
        binding: 'DB',
        database_name: 'tms',
        database_id: '00000000-0000-0000-0000-000000000000',
        migrations_dir: 'db/migrations',
        migrations_table: 'd1_migrations',
      },
    ],
  },
});

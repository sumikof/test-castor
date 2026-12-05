import { defineHandler } from 'void';

/** Liveness probe (Docker healthcheck, regression runner). No DB access and no authentication. */
export const GET = defineHandler((c) => c.json({ status: 'ok' }));

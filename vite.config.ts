import { voidReact } from '@void/react/plugin';
import { defineConfig } from 'vite';
import { voidPlugin } from 'void';

// VITE_HOST=0.0.0.0 inside Docker (compose.yaml); loopback otherwise.
// VOID_PERSIST_TO moves the local D1 / Durable Object state (Docker volume, regression runs, tests).
const persistTo = process.env.VOID_PERSIST_TO;

export default defineConfig({
  server: {
    host: process.env.VITE_HOST ?? '127.0.0.1',
    port: Number(process.env.VITE_PORT ?? 5173),
    strictPort: true,
  },
  plugins: [voidPlugin(persistTo ? { persistTo } : {}), voidReact()],
});

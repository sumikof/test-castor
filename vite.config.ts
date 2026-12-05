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
    // Bind mounts on macOS/Windows may not deliver file events into the container.
    watch: process.env.VITE_USE_POLLING === '1' ? { usePolling: true, interval: 300 } : undefined,
  },
  plugins: [voidPlugin(persistTo ? { persistTo } : {}), voidReact()],
});

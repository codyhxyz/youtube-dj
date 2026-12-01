// Dev harness: serve the renderer in a plain browser with the mock engine.
//   npx vite --config src/renderer/dev/vite.config.ts   then open http://localhost:5199/?mock=1
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const repo = resolve(import.meta.dirname, '../../..');

export default defineConfig({
  root: resolve(repo, 'src/renderer'),
  resolve: { alias: { '@shared': resolve(repo, 'src/shared') } },
  plugins: [react()],
  server: { port: 5199, strictPort: true },
  worker: { format: 'es' },
});

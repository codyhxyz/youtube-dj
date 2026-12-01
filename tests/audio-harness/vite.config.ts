// Serves the audio harness page (tests/e2e/audio-engine.spec.ts starts it with Vite's JS API).
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const here = import.meta.dirname;

export default defineConfig({
  root: here,
  resolve: { alias: { '@shared': resolve(here, '../../src/shared') } },
  server: { fs: { allow: [resolve(here, '../..')] } },
  worker: { format: 'es' },
  logLevel: 'warn',
  clearScreen: false,
});

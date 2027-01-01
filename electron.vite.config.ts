import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    build: { outDir: 'out/main', lib: { entry: resolve('src/main/index.ts') } },
    resolve: { alias: { '@shared': resolve('src/shared') } },
  },
  preload: {
    build: {
      outDir: 'out/preload',
      // Sandboxed preloads can't require() a shared chunk, so each entry is bundled whole.
      isolatedEntries: true,
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts'), youtube: resolve('src/preload/youtube.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
    resolve: { alias: { '@shared': resolve('src/shared') } },
  },
  renderer: {
    root: 'src/renderer',
    build: { outDir: 'out/renderer', rollupOptions: { input: resolve('src/renderer/index.html') } },
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [react()],
    worker: { format: 'es' },
  },
});

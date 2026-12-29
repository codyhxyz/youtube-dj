import { defineConfig } from '@playwright/test';

// `npm run test:e2e` tests the dev build; `npm run test:packaged` sets YTDJ_PACKAGED_APP and tests the
// built .app instead (app.spec.ts in packaged mode + main-packaged.spec.ts).
const packaged = !!process.env.YTDJ_PACKAGED_APP;

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: packaged ? ['app.spec.ts', 'main-packaged.spec.ts'] : ['*.spec.ts'],
  testIgnore: packaged ? [] : ['main-packaged.spec.ts'],
  timeout: 120_000,
  // The packaged specs only need the network, so they run side by side; the dev suite measures audio timing.
  workers: packaged ? 2 : 1,
  reporter: 'list',
});

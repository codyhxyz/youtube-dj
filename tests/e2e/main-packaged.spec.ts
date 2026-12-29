// The packaged app (npm run dist) boots from its bundle location with no Homebrew on PATH, finds its
// preload + renderer, can run a WASM AudioWorklet from a blob: module (what signalsmith-stretch
// does), and downloads + serves a real track.
// Run with `npm run test:packaged` (builds dist/, then runs this and app.spec.ts against the .app),
// or point YTDJ_PACKAGED_APP at "/Applications/YouTube DJ.app".
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ToolStatus } from '../../src/shared/types';

const appPath = process.env.YTDJ_PACKAGED_APP;
if (!appPath) throw new Error('main-packaged.spec.ts needs YTDJ_PACKAGED_APP (use npm run test:packaged)');

let app: ElectronApplication;
let page: Page;
const pageErrors: string[] = [];

test.beforeAll(async () => {
  const userData = mkdtempSync(join(tmpdir(), 'ytdj-e2e-packaged-'));
  app = await electron.launch({
    executablePath: join(resolve(appPath!), 'Contents/MacOS/YouTube DJ'),
    args: ['--mute-audio'],
    cwd: tmpdir(),
    // Clean environment: no Homebrew, no node, no deno on PATH.
    env: { HOME: process.env.HOME!, TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', YTDJ_HIDDEN: '1', YTDJ_USER_DATA: userData },
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()));
  await page.waitForLoadState('load');
});

test.afterAll(async () => {
  await app?.close();
});

test('boots from the bundle: packaged main, preload and renderer', async () => {
  const where = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, appPath: app.getAppPath() }));
  expect(where.packaged).toBe(true);
  expect(where.appPath).toMatch(/YouTube DJ\.app\/Contents\/Resources\/app\.asar$/);
  expect(page.url()).toMatch(/app\.asar\/out\/renderer\/index\.html$/);
  expect(await page.evaluate(() => typeof window.ytdj?.download)).toBe('function'); // preload found
  expect(await page.evaluate(() => window.ytdj.isTest)).toBe(false);
  expect(await page.evaluate(() => document.querySelectorAll('script[src*="assets/"]').length)).toBeGreaterThan(0);
});

test('blob: AudioWorklet that instantiates WASM runs under the app CSP (signalsmith-stretch path)', async () => {
  const result = await page.evaluate(async () => {
    // Smallest valid wasm: (module (func (export "f") (result i32) i32.const 42))
    const wasm = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10, 6, 1, 4, 0, 65, 42, 11];
    const code = `
      const bytes = new Uint8Array(${JSON.stringify(wasm)});
      registerProcessor('probe', class extends AudioWorkletProcessor {
        constructor() {
          super();
          WebAssembly.instantiate(bytes).then(
            ({ instance }) => this.port.postMessage('wasm:' + instance.exports.f()),
            (e) => this.port.postMessage('error:' + e.message));
        }
        process() { return true; }
      });`;
    const ctx = new AudioContext();
    try {
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      const node = new AudioWorkletNode(ctx, 'probe');
      return await new Promise<string>((res) => (node.port.onmessage = (e) => res(String(e.data))));
    } catch (e) {
      return 'error:' + (e as Error).message;
    } finally {
      void ctx.close();
    }
  });
  expect(result).toBe('wasm:42');
});

test('yt-dlp installs and a real track downloads + streams over ytdj-audio://', async () => {
  await expect
    .poll(async () => page.evaluate(() => window.ytdj.toolStatus()), { timeout: 120_000 })
    .toMatchObject({ ready: true, error: null });
  const s: ToolStatus = await page.evaluate(() => window.ytdj.toolStatus());
  expect(s.jsRuntime.path).toMatch(/YouTube DJ\.app\/Contents\/MacOS\/YouTube DJ$/);
  expect(s.jsRuntime.version).toMatch(/^v\d+\./);

  const out = await page.evaluate(async () => {
    const [first] = await window.ytdj.search('daft punk one more time', 3);
    const track = await window.ytdj.download(first);
    const res = await fetch(window.ytdj.audioUrl(track.id));
    return { fileName: track.fileName, bytes: track.bytes, fetched: (await res.arrayBuffer()).byteLength };
  });
  expect(out.fileName).toMatch(/\.(webm|m4a)$/);
  expect(out.fetched).toBe(out.bytes);
  expect(pageErrors.filter((e) => /ytdj|preload|Failed to load/i.test(e))).toEqual([]);
});

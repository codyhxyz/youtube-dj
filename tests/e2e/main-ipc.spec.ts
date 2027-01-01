// Main process + preload end to end: real app, real yt-dlp, real YouTube, isolated userData.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { CachedTrack, DownloadProgress, ToolStatus, TrackMeta } from '../../src/shared/types';

const root = resolve(import.meta.dirname, '../..');
let app: ElectronApplication;
let page: Page;
let userData: string;

test.beforeAll(async () => {
  execSync('npx electron-vite build', { cwd: root, stdio: 'inherit' });
  userData = mkdtempSync(join(tmpdir(), 'ytdj-e2e-main-'));
  app = await electron.launch({
    args: ['--mute-audio', root],
    cwd: root,
    env: { ...process.env, YTDJ_TEST: '1', YTDJ_HIDDEN: '1', YTDJ_USER_DATA: userData },
  });
  page = await app.firstWindow();
  await page.waitForFunction(() => typeof window.ytdj?.search === 'function');
});

test.afterAll(async () => {
  await app?.close();
});

test('userData override and test flag', async () => {
  expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(userData);
  expect(await page.evaluate(() => window.ytdj.isTest)).toBe(true);
  expect(await page.evaluate(() => window.ytdj.audioUrl('FGBhQbmPwH8'))).toBe('ytdj-audio://track/FGBhQbmPwH8');
});

test('tools become ready: managed yt-dlp + Electron-as-Node runtime', async () => {
  await expect
    .poll(async () => page.evaluate(() => window.ytdj.toolStatus()), { timeout: 120_000 })
    .toMatchObject({ ready: true, error: null });
  const s: ToolStatus = await page.evaluate(() => window.ytdj.toolStatus());
  expect(s.ytdlp.path).toBe(join(userData, 'bin', 'yt-dlp'));
  expect(s.ytdlp.version).toMatch(/^\d{4}\.\d{2}\.\d{2}/);
  expect(s.jsRuntime.version).toMatch(/^v\d+\./);
});

test('media permission: output devices have labels and setSinkId works without getUserMedia', async () => {
  const r = await page.evaluate(async () => {
    const outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput');
    const ctx = new AudioContext();
    await (ctx as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(outs[0]?.deviceId ?? '');
    await ctx.close();
    return { count: outs.length, labelled: outs.filter((d) => d.label).length };
  });
  expect(r.count).toBeGreaterThan(0);
  expect(r.labelled).toBe(r.count);
});

test('settings defaults round-trip', async () => {
  const s = await page.evaluate(() => window.ytdj.getSettings());
  expect(s).toMatchObject({ view: 'essentials', mainOutputDeviceId: 'default', tempoRange: 16, keyLockDefault: true, quantize: true, crossfaderCurve: 'smooth' });
  const next = await page.evaluate(() => window.ytdj.setSettings({ tempoRange: 8 }));
  expect(next.tempoRange).toBe(8);
});

test('search → download → library → fetch audioUrl', async () => {
  const results: TrackMeta[] = await page.evaluate(() => window.ytdj.search('daft punk one more time', 5));
  expect(results.length).toBeGreaterThan(0);
  const first = results[0];
  expect(first.url).toBe(`https://www.youtube.com/watch?v=${first.id}`);

  const { track, events } = await page.evaluate(async (meta) => {
    const events: DownloadProgress[] = [];
    const off = window.ytdj.onDownloadProgress((p) => events.push(p));
    // Two concurrent calls share one yt-dlp process.
    const [track] = await Promise.all([window.ytdj.download(meta), window.ytdj.download(meta)]);
    off();
    return { track, events };
  }, first);
  expect(track.id).toBe(first.id);
  expect(track.fileName).toMatch(new RegExp(`^${first.id}\\.(webm|m4a)$`));
  expect(track.bytes).toBeGreaterThan(100_000);
  const phases = events.map((e) => e.phase);
  expect(phases).toContain('downloading');
  expect(phases.at(-1)).toBe('done');
  expect(phases).not.toContain('error');

  const lib: CachedTrack[] = await page.evaluate(() => window.ytdj.listLibrary());
  expect(lib.map((t) => t.id)).toContain(first.id);

  const fetched = await page.evaluate(async (id) => {
    const res = await fetch(window.ytdj.audioUrl(id));
    return { status: res.status, type: res.headers.get('content-type'), bytes: (await res.arrayBuffer()).byteLength };
  }, first.id);
  expect(fetched).toEqual({ status: 200, type: track.fileName.endsWith('.webm') ? 'audio/webm' : 'audio/mp4', bytes: track.bytes });

  // Idempotent: already cached → same track, no new download.
  const again: CachedTrack = await page.evaluate((meta) => window.ytdj.download(meta), first);
  expect(again).toEqual(track);

  const patched = await page.evaluate((id) => window.ytdj.updateTrack(id, { cuePointSec: 1.5 }), first.id);
  expect(patched.cuePointSec).toBe(1.5);
});

test('unknown audio 404s; bad input rejects with a real message', async () => {
  const status = await page.evaluate(async () => (await fetch(window.ytdj.audioUrl('aaaaaaaaaaa'))).status);
  expect(status).toBe(404);
  const err = await page.evaluate(() => window.ytdj.resolve('not a url').then(() => null, (e: Error) => e.message));
  expect(err).toBe('Not a YouTube URL, playlist, or video id: "not a url"');
  const dlErr = await page.evaluate(() =>
    window.ytdj
      .download({ id: 'xxxxxxxxxxx', title: 'x', channel: '', durationSec: null, thumbnailUrl: null, url: '' })
      .then(() => null, (e: Error) => e.message),
  );
  expect(dlErr).toMatch(/ERROR: \[youtube\] xxxxxxxxxxx/); // yt-dlp's own stderr
});

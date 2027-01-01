// Whole-app end to end: real Electron app, real UI, real yt-dlp, real YouTube, real audio engine.
// This is spec.md §8.2 — the proof that the app does what it exists to do.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
let app: ElectronApplication;
let page: Page;
const consoleErrors: string[] = [];

test.describe.configure({ mode: 'serial' });

// Set YTDJ_PACKAGED_APP="/Applications/YouTube DJ.app" to run this against an installed build on a clean PATH.
const packaged = process.env.YTDJ_PACKAGED_APP;

test.beforeAll(async () => {
  const userData = mkdtempSync(join(tmpdir(), 'ytdj-e2e-app-'));
  if (packaged) {
    app = await electron.launch({
      executablePath: join(packaged, 'Contents/MacOS/YouTube DJ'),
      args: ['--mute-audio'],
      env: { HOME: process.env.HOME!, TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', YTDJ_TEST: '1', YTDJ_HIDDEN: '1', YTDJ_USER_DATA: userData },
    });
  } else {
    execSync('npx electron-vite build', { cwd: root, stdio: 'inherit' });
    app = await electron.launch({ args: ['--mute-audio', root], cwd: root, env: { ...process.env, YTDJ_TEST: '1', YTDJ_HIDDEN: '1', YTDJ_USER_DATA: userData } });
  }
  page = await app.firstWindow();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page.waitForFunction(() => !!window.__ytdjTest, null, { timeout: 30_000 });
  const gate = page.getByRole('dialog', { name: 'Start audio' });
  if (await gate.isVisible()) await gate.getByRole('button').click();
  await page.waitForFunction(() => window.__ytdjTest!.engine.context.state === 'running');
  await expect
    .poll(() => page.evaluate(() => window.ytdj.toolStatus().then((s) => s.ready)), { timeout: 120_000 })
    .toBe(true);
});

test.afterAll(async () => {
  await app?.close();
});

const trackTitle = (id: string | null) =>
  page.evaluate(async (i) => (await window.ytdj.listLibrary()).find((t) => t.id === i)?.title ?? null, id);
const deckState = (id: 'A' | 'B') => page.evaluate((d) => window.__ytdjTest!.engine.decks[d].getState(), id);

async function searchAndLoad(query: string, deck: 'A' | 'B', title: RegExp): Promise<void> {
  const box = page.getByRole('textbox', { name: 'Search YouTube or paste a link' });
  await box.fill(query);
  await box.press('Enter');
  // Wait for *these* results, not the previous search's rows.
  const row = page.getByRole('region', { name: 'Library' }).locator('[draggable="true"]').filter({ hasText: title }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByTitle(`Load into deck ${deck}`).click();
  await expect
    .poll(async () => {
      const s = await deckState(deck);
      return s.loaded && title.test((await trackTitle(s.trackId)) ?? '') && s.analysis?.bpm != null && s.analysis?.key != null;
    }, { timeout: 90_000 })
    .toBe(true);
}

const ONE_MORE_TIME = 'https://www.youtube.com/watch?v=FGBhQbmPwH8';
const AROUND_THE_WORLD = 'https://youtu.be/K0HSD_i2DvA';

/** What ⌘V does, without touching the real clipboard. */
const paste = (selector: string, text: string) =>
  page.evaluate(
    ([sel, t]) => {
      const data = new DataTransfer();
      data.setData('text/plain', t);
      document.querySelector(sel)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    [selector, text],
  );
const expectLoaded = (deck: 'A' | 'B', id: string) =>
  expect.poll(() => deckState(deck).then((s) => s.trackId), { timeout: 90_000 }).toBe(id);

const showView = async (view: 'Essentials' | 'Pro') => {
  await page.getByRole('radio', { name: view }).click();
  await expect(page.getByRole('radio', { name: view })).toBeChecked();
};

test('clicking Open link puts the video on the empty deck', async () => {
  const box = page.getByRole('textbox', { name: 'Search YouTube or paste a link' });
  await box.fill(ONE_MORE_TIME);
  await page.getByRole('button', { name: 'Open link' }).click();
  await expect(box).toHaveValue('');
  await expectLoaded('A', 'FGBhQbmPwH8');
});

test('pasting a link anywhere fills the other deck, then the queue, and never replaces a track', async () => {
  await paste('body', AROUND_THE_WORLD);
  await expectLoaded('B', 'K0HSD_i2DvA');
  // Into a box that still holds an old search.
  const box = page.getByRole('textbox', { name: 'Search YouTube or paste a link' });
  await box.fill('old search');
  await paste('.search input', AROUND_THE_WORLD);
  await expect(page.getByRole('tab', { name: /Queue/ })).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 });
  await expect(page.getByRole('region', { name: 'Library' }).locator('[draggable="true"]')).toHaveCount(1);
  expect((await deckState('A')).trackId).toBe('FGBhQbmPwH8');
  expect((await deckState('B')).trackId).toBe('K0HSD_i2DvA');
});

test('a link dropped on a deck loads there, and a bad one says so', async () => {
  const drop = (link: string) =>
    page.evaluate((l) => {
      const data = new DataTransfer();
      data.setData('text/uri-list', l);
      document.querySelector('section.deck-A')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }, link);
  await drop('https://example.com/song');
  await expect(page.getByRole('region', { name: 'Deck A' }).getByRole('alert')).toContainText('Not a YouTube URL');
  await drop(AROUND_THE_WORLD);
  await expectLoaded('A', 'K0HSD_i2DvA');
});

test('search a YouTube track, load it on deck A, and it plays out loud', async () => {
  await searchAndLoad('daft punk one more time', 'A', /one more time/i);
  // Real-track analysis: One More Time is ~122.9 BPM with a steady grid.
  const s = await deckState('A');
  expect(s.analysis!.bpm!).toBeGreaterThan(122.4);
  expect(s.analysis!.bpm!).toBeLessThan(123.4);
  expect(s.analysis!.firstBeatSec!).toBeGreaterThan(4);
  expect(s.analysis!.firstBeatSec!).toBeLessThan(5);
  expect(s.analysis!.key!.confidence).toBeGreaterThan(0);

  await page.getByRole('region', { name: 'Deck A' }).getByRole('button', { name: 'Play' }).click();
  const p0 = await page.evaluate(() => window.__ytdjTest!.engine.decks.A.getPosition());
  await page.waitForTimeout(2000);
  const p1 = await page.evaluate(() => window.__ytdjTest!.engine.decks.A.getPosition());
  expect(p1 - p0).toBeGreaterThan(1.7);
  expect(p1 - p0).toBeLessThan(2.3);
  expect(await page.evaluate(() => window.__ytdjTest!.masterRms())).toBeGreaterThan(0.01);
});

test('pitch buttons in the UI move the pitch while playing', async () => {
  await showView('Pro');
  const deckA = page.getByRole('region', { name: 'Deck A' });
  await deckA.getByTitle('Up one semitone').click();
  await deckA.getByTitle('Up one semitone').click();
  await deckA.getByTitle('Up 10 cents').click();
  const s = await deckState('A');
  expect(s.pitchSemis).toBeCloseTo(2.1, 5);
  expect(s.effectiveSemis).toBeCloseTo(2.1, 5);
  expect(s.playing).toBe(true);
  await deckA.getByTitle('Reset pitch').click();
  expect((await deckState('A')).pitchSemis).toBe(0);
});

test('deck B: SYNC matches BPM and KEY SYNC lands on a compatible key', async () => {
  await searchAndLoad('daft punk around the world', 'B', /around the world/i);
  expect((await deckState('B')).analysis!.bpm!).toBeGreaterThan(119);
  expect((await deckState('B')).analysis!.bpm!).toBeLessThan(123);
  const deckB = page.getByRole('region', { name: 'Deck B' });
  await deckB.getByRole('button', { name: 'Play' }).click();
  await deckB.getByTitle('Match BPM and beat phase to deck A').click();
  await deckB.getByTitle('Shift pitch to a key that mixes with deck A').click();
  const a = await deckState('A');
  const b = await deckState('B');
  expect(Math.abs(b.effectiveBpm! - a.effectiveBpm!)).toBeLessThan(0.05);
  expect(Math.abs(b.pitchSemis)).toBeLessThanOrEqual(6);
  const ca = a.effectiveKey!.camelot;
  const cb = b.effectiveKey!.camelot;
  const num = (c: string) => Number.parseInt(c, 10);
  const dist = Math.min((num(ca) - num(cb) + 12) % 12, (num(cb) - num(ca) + 12) % 12);
  const compatible = (ca.slice(-1) === cb.slice(-1) && dist <= 1) || (ca !== cb && dist === 0);
  expect(ca === cb || compatible, `${ca} vs ${cb}`).toBe(true);
  if (process.env.YTDJ_SHOT) {
    await page.waitForTimeout(1500);
    const brokenThumbs = await page.$$eval('img', (imgs) => imgs.filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src));
    console.log('broken thumbnails:', JSON.stringify(brokenThumbs));
    await page.screenshot({ path: process.env.YTDJ_SHOT });
  }
});

test('Essentials: Original and Match work, and Pro settings left on can be cleared', async () => {
  const deckB = page.getByRole('region', { name: 'Deck B' });
  await page.getByLabel('Kill Low B').click();
  expect(await deckB.getByRole('button').count()).toBeGreaterThan(40);
  await showView('Essentials');
  expect((await page.evaluate(() => window.ytdj.getSettings())).view).toBe('essentials');

  await expect(deckB.getByRole('status')).toContainText('EQ');
  await deckB.getByRole('button', { name: 'Clear' }).click();
  expect(await page.evaluate(() => window.__ytdjTest!.engine.mixer.getState().channels.B.eqLow)).toBe(0);
  await expect(deckB.getByRole('button')).toHaveCount(5);

  await deckB.getByRole('button', { name: 'Original' }).click();
  expect(await deckState('B')).toMatchObject({ pitchSemis: 0, tempoPct: 0 });
  await deckB.getByRole('button', { name: 'Pitch up' }).click();
  expect((await deckState('B')).pitchSemis).toBe(1);

  await deckB.getByRole('button', { name: 'Match A' }).click();
  const a = await deckState('A');
  const b = await deckState('B');
  expect(Math.abs(b.effectiveBpm! - a.effectiveBpm!)).toBeLessThan(0.05);
  expect(b.pitchSemis).not.toBe(1);
});

test('pitch proof inside the app: 440 Hz sine through the real engine', async () => {
  await page.evaluate(async () => {
    const t = window.__ytdjTest!;
    t.engine.decks.B.pause();
    t.engine.decks.A.pause();
    t.engine.mixer.setCrossfader(0);
    await t.loadSine('A', 440, 30);
    t.engine.decks.A.setKeyLock(true);
    t.engine.decks.A.play();
  });
  const measure = async () => {
    await page.waitForTimeout(400);
    return page.evaluate(() => window.__ytdjTest!.dominantFrequency());
  };
  const set = (fn: string) => page.evaluate(fn);

  expect(await measure()).toBeCloseTo(440, -1);
  await set(`window.__ytdjTest.engine.decks.A.setPitchSemis(12)`);
  expect(Math.abs((await measure()) / 880 - 1)).toBeLessThan(0.02);
  await set(`window.__ytdjTest.engine.decks.A.setPitchSemis(-12)`);
  expect(Math.abs((await measure()) / 220 - 1)).toBeLessThan(0.02);
  await set(`(() => { const d = window.__ytdjTest.engine.decks.A; d.setPitchSemis(0); d.setTempoRange(50); d.setTempoPct(50); })()`);
  expect(Math.abs((await measure()) / 440 - 1)).toBeLessThan(0.02);
  await set(`window.__ytdjTest.engine.decks.A.setKeyLock(false)`);
  expect(Math.abs((await measure()) / 660 - 1)).toBeLessThan(0.02);
});

test('no console errors', () => {
  expect(consoleErrors).toEqual([]);
});

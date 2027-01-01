// The Browse tab end to end: the real youtube.com in its native view, real clicks, real downloads.
// Playwright can't reach into that view, so it is driven through its webContents in the main process.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const SEARCH = 'https://www.youtube.com/results?search_query=daft+punk+around+the+world';
let app: ElectronApplication;
let page: Page;
const consoleErrors: string[] = [];
let mainLog = ''; // what the main process printed

test.describe.configure({ mode: 'serial' });

const packaged = process.env.YTDJ_PACKAGED_APP;

test.beforeAll(async () => {
  // Otherwise Playwright makes every page light, and YouTube would not look as it does in the app.
  const colorScheme = null;
  const userData = mkdtempSync(join(tmpdir(), 'ytdj-e2e-browser-'));
  if (packaged) {
    app = await electron.launch({
      colorScheme,
      executablePath: join(packaged, 'Contents/MacOS/YouTube DJ'),
      args: ['--mute-audio'],
      env: { HOME: process.env.HOME!, TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', YTDJ_TEST: '1', YTDJ_HIDDEN: '1', YTDJ_USER_DATA: userData },
    });
  } else {
    execSync('npx electron-vite build', { cwd: root, stdio: 'inherit' });
    app = await electron.launch({ colorScheme, args: ['--mute-audio', root], cwd: root, env: { ...process.env, YTDJ_TEST: '1', YTDJ_HIDDEN: '1', YTDJ_USER_DATA: userData } });
  }
  for (const out of [app.process().stdout!, app.process().stderr!]) out.on('data', (d) => (mainLog += d));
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

const toolbar = () => page.getByRole('toolbar', { name: 'YouTube browser' });
const tab = (name: string) => page.getByRole('tab', { name });
const deck = (id: 'A' | 'B') => page.getByRole('region', { name: `Deck ${id}`, exact: true });
const deckState = (id: 'A' | 'B') => page.evaluate((d) => window.__ytdjTest!.engine.decks[d].getState(), id);

/** The native view as main sees it; null until Browse first opens. */
const view = () =>
  app.evaluate(({ BrowserWindow, session }) => {
    const v = BrowserWindow.getAllWindows()[0].contentView.children.find(
      (c): c is Electron.WebContentsView => 'webContents' in c && (c as Electron.WebContentsView).webContents.session === session.fromPartition('persist:youtube'),
    );
    return v ? { url: v.webContents.getURL(), loading: v.webContents.isLoading(), muted: v.webContents.isAudioMuted(), visible: v.getVisible(), bounds: v.getBounds() } : null;
  });

/** Runs code in the YouTube page. */
const inYoutube = <T>(code: string): Promise<T> =>
  app.evaluate(({ webContents, session }, js) => webContents.getAllWebContents().find((w) => w.session === session.fromPartition('persist:youtube'))!.executeJavaScript(js), code);

/** Real input through Chromium's input pipeline, so the page and our buttons see trusted events. */
const mouse = (type: 'mouseMove' | 'mouseDown' | 'mouseUp', x: number, y: number) =>
  app.evaluate(
    ({ webContents, session }, e) => {
      const button = e.type === 'mouseMove' ? {} : { button: 'left' as const, clickCount: 1 };
      webContents.getAllWebContents().find((w) => w.session === session.fromPartition('persist:youtube'))!.sendInputEvent({ ...e, ...button });
    },
    { type, x: Math.round(x), y: Math.round(y) },
  );

async function click(x: number, y: number): Promise<void> {
  await mouse('mouseMove', x, y);
  await mouse('mouseDown', x, y);
  await mouse('mouseUp', x, y);
}

interface Link {
  id: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Scrolls to a link for a video about `title` (never `not`) and returns it once the pointer could hit it. */
const findVideo = (kind: 'thumbnail' | 'title', title: RegExp, not = '') =>
  inYoutube<Link | null>(`(() => {
    const idOf = (a) => new URL(a.href).searchParams.get('v');
    const links = [...document.querySelectorAll('a[href*="/watch?v="]')].filter((a) => a.getBoundingClientRect().width > 0);
    // A Mix has a video link too, but its card is for the whole list.
    const titles = links.filter((a) => ${title}.test(a.textContent) && !/^\\s*Mix\\b/.test(a.textContent) && idOf(a) !== ${JSON.stringify(not)});
    for (const t of titles) {
      const a = ${JSON.stringify(kind)} === 'title' ? t : links.find((l) => idOf(l) === idOf(t) && l.offsetWidth >= 200 && l.offsetHeight >= 100);
      if (!a) continue;
      a.scrollIntoView({ block: 'center', behavior: 'instant' });
      const { x, y, width, height } = a.getBoundingClientRect();
      const hit = document.elementFromPoint(x + width / 2, y + height / 2)?.closest('a');
      return hit && idOf(hit) === idOf(a) ? { id: idOf(a), text: a.textContent.replace(/\\s+/g, ' ').trim(), x, y, width, height } : null;
    }
    return null;
  })()`);

/** True when our buttons, not YouTube's page, are what the pointer would hit at this spot. */
const buttonsAt = (x: number, y: number) =>
  inYoutube<boolean>(`(() => { const el = document.elementFromPoint(${x}, ${y}); return !!el && el.parentElement === document.documentElement && el !== document.body; })()`);

async function loaded(id: 'A' | 'B', videoId: string): Promise<void> {
  await expect
    .poll(async () => {
      const error = await page.evaluate((d) => document.querySelector(`.browse-alert, [aria-label="Deck ${d}"] .deck-err`)?.textContent ?? null, id);
      if (error) throw new Error(`Deck ${id} failed: ${error}`);
      const s = await deckState(id);
      return s.loaded && s.trackId === videoId && s.analysis?.bpm != null;
    }, { timeout: 90_000 })
    .toBe(true);
}

/** The saved track must hold what YouTube itself says about the video, not the pick's stand-in. */
async function hasRealMetadata(videoId: string): Promise<void> {
  const res = await fetch(`https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=${videoId}`);
  expect(res.status).toBe(200);
  const real = (await res.json()) as { title: string; author_name: string };
  const track = await page.evaluate(async (i) => (await window.ytdj.listLibrary()).find((t) => t.id === i), videoId);
  expect(track).toMatchObject({ title: real.title, channel: real.author_name });
  expect(track!.durationSec).toBeGreaterThan(30);
  // The decoded audio is as long as yt-dlp says the video is.
  const durations = await page.evaluate(() => (['A', 'B'] as const).map((d) => window.__ytdjTest!.engine.decks[d].getState()).map((s) => [s.trackId, s.durationSec] as const));
  expect(Math.abs(durations.find(([i]) => i === videoId)![1] - track!.durationSec!)).toBeLessThan(2);
}

let loadedOnB = '';

test('Browse opens youtube.com over the decks, muted', async () => {
  expect(await view()).toBeNull(); // nothing talks to YouTube's site until Browse is opened
  for (const d of ['A', 'B'] as const) await expect(deck(d)).toBeVisible();
  await tab('Browse').click();
  await expect.poll(async () => (await view())?.url ?? '', { timeout: 30_000 }).toMatch(/^https:\/\/www\.youtube\.com\//);
  await expect.poll(() => inYoutube<boolean>(`!!document.querySelector('ytd-app') && document.title.includes('YouTube')`), { timeout: 30_000 }).toBe(true);

  for (const d of ['A', 'B'] as const) await expect(deck(d)).toBeHidden();
  await expect(page.locator('.waves')).toBeVisible();
  const v = (await view())!;
  expect(v.visible).toBe(true);
  expect(v.muted).toBe(true);
  expect(v.bounds.height).toBeGreaterThan(500);
  const box = (await page.locator('.browse-view').boundingBox())!;
  for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(v.bounds[k] - box[k]), k).toBeLessThanOrEqual(1);
  await expect(toolbar().getByRole('button', { name: 'Load A' })).toBeDisabled(); // no video is open
});

test('a deck error shows while the decks are covered', async () => {
  await page.keyboard.press('c');
  const alert = page.locator('.browse-alert');
  await expect(alert).toContainText('Sync needs a beatgrid on both decks');
  await alert.getByRole('button', { name: 'Dismiss' }).click();
  await expect(alert).toBeHidden();
});

test('the page opens links outside only when pressed, once per press, and downloads nothing', async () => {
  await inYoutube(`void open('https://example.com/unasked')`);
  await expect.poll(() => mainLog).toContain('blocked a window nobody pressed for: https://example.com/unasked');

  await inYoutube(`(() => {
    const a = Object.assign(document.createElement('a'), { id: 'ytdj-test', href: 'https://example.com/asked', target: '_blank' });
    a.style.cssText = 'position: fixed; top: 0; left: 0; width: 200px; height: 200px; z-index: 2147483647';
    a.addEventListener('click', () => setTimeout(() => open('https://example.com/second'), 50));
    document.documentElement.append(a);
  })()`);
  await click(100, 100);
  await expect.poll(() => mainLog).toContain('would open in the default browser: https://example.com/asked');
  await expect.poll(() => mainLog).toContain('blocked a window nobody pressed for: https://example.com/second');
  await inYoutube(`document.getElementById('ytdj-test').remove()`);

  await inYoutube(`Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['x'])), download: 'x.dmg' }).click()`);
  await expect.poll(() => mainLog).toContain('refused to download blob:https://www.youtube.com/');
});

test('the B button over a real thumbnail loads that video on deck B', async () => {
  await app.evaluate(({ webContents, session }, url) => {
    void webContents.getAllWebContents().find((w) => w.session === session.fromPartition('persist:youtube'))!.loadURL(url);
  }, SEARCH);
  await expect.poll(async () => (await view())!.loading, { timeout: 30_000 }).toBe(false);

  // YouTube's ads load late and push the results down, so point again if the thumbnail has moved on.
  let thumb!: Link;
  const onB = () => ({ x: thumb.x + 55, y: thumb.y + 21 }); // the middle of B: see the CSS in src/preload/youtube.ts
  const point = () =>
    expect(async () => {
      const found = await findVideo('thumbnail', /around the world/i);
      expect(found, 'a thumbnail on screen').not.toBeNull();
      thumb = found!;
      await mouse('mouseMove', 5, 5);
      await expect.poll(() => buttonsAt(onB().x, onB().y), { timeout: 1000 }).toBe(false);
      await mouse('mouseMove', thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
      await expect.poll(() => buttonsAt(onB().x, onB().y), { timeout: 1000 }).toBe(true);
      await page.waitForTimeout(1500); // the inline preview starts in this time, and must not take the buttons away
      expect(await buttonsAt(onB().x, onB().y)).toBe(true);
    }).toPass({ timeout: 30_000 });
  await point();

  // The same push, on purpose: buttons left behind would sit on another video.
  const pushDown = (by: string) =>
    inYoutube<number>(`(() => {
      const a = [...document.querySelectorAll('a[href*="v=${thumb.id}"]')].find((l) => l.offsetWidth >= 200 && l.offsetHeight >= 100);
      a.parentElement.style.marginTop = ${JSON.stringify(by)};
      return a.getBoundingClientRect().y;
    })()`);
  expect(await pushDown('60px')).toBeGreaterThan(thumb.y + 50);
  await expect.poll(() => buttonsAt(onB().x, onB().y)).toBe(false);
  await pushDown('');
  await point();
  await mouse('mouseMove', onB().x, onB().y);

  if (process.env.YTDJ_SHOT_DIR) await shoot('browse');

  // A hidden window never has the keyboard, so pretend the view took it, as a real click makes it do.
  await app.evaluate(({ BrowserWindow, webContents, session }) => {
    const wc = webContents.getAllWebContents().find((w) => w.session === session.fromPartition('persist:youtube'))!;
    const appPage = BrowserWindow.getAllWindows()[0].webContents;
    wc.isFocused = () => true;
    appPage.focus = () => void Reflect.deleteProperty(wc, 'isFocused');
  });
  const { id } = thumb;
  await click(onB().x, onB().y);
  const returned = () =>
    app.evaluate(({ webContents, session }) => !Object.hasOwn(webContents.getAllWebContents().find((w) => w.session === session.fromPartition('persist:youtube'))!, 'isFocused'));
  await expect.poll(returned, 'the pick gave the keyboard back to the app').toBe(true);
  await expect(toolbar()).toContainText(/B\s*(Starting|Downloading|Decoding|Analyzing)/); // the covered deck's progress
  await loaded('B', id);
  expect((await view())!.url).toBe(SEARCH); // the press stayed ours: YouTube didn't open the video
  await hasRealMetadata(id);
  loadedOnB = id;
});

test('a video opened by clicking in YouTube loads on deck A from the toolbar', async () => {
  await inYoutube(`window.__sameDocument = true`);
  const title = await findVideo('title', /around the world/i, loadedOnB);
  expect(title, 'a title link for another video').not.toBeNull();
  await click(title!.x + Math.min(title!.width / 2, 60), title!.y + title!.height / 2);
  await expect.poll(async () => (await view())!.url, { timeout: 30_000 }).toContain(`/watch?v=${title!.id}`);
  expect(await inYoutube(`window.__sameDocument === true`)).toBe(true); // YouTube swapped the page in place

  // YouTube changes the address first and the page's title a little later.
  await expect(toolbar()).toContainText(title!.text, { timeout: 30_000 });

  if (process.env.YTDJ_SHOT_DIR) await shoot('watch');
  await toolbar().getByRole('button', { name: 'Load A' }).click();
  await loaded('A', title!.id);
  await hasRealMetadata(title!.id);

  await toolbar().getByRole('button', { name: 'Queue' }).click();
  await expect(toolbar().getByRole('button', { name: 'Queued' })).toBeVisible();
  await expect(tab('Queue')).toContainText('1');
});

test('the YouTube page is muted while its video plays', async () => {
  await expect.poll(() => inYoutube<boolean>(`[...document.querySelectorAll('video')].some((v) => !v.paused && v.currentTime > 0)`), { timeout: 30_000 }).toBe(true);
  expect((await view())!.muted).toBe(true);
  expect(await page.evaluate(() => window.ytdj.browser.getState().then((s) => s.muted))).toBe(true);
  await expect(toolbar().getByRole('button', { name: 'Page sound off' })).toBeVisible();
});

test('a cue preview ends when the keyboard goes to YouTube', async () => {
  await page.keyboard.down('x');
  await expect.poll(async () => (await deckState('A')).playing).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(async () => (await deckState('A')).playing).toBe(false);
  await page.keyboard.up('x');
});

test('leaving the tab hides YouTube, pauses it, and brings the decks back', async () => {
  await tab('Collection').click();
  await expect.poll(async () => (await view())!.visible).toBe(false);
  await expect.poll(() => inYoutube<boolean>(`[...document.querySelectorAll('video')].every((v) => v.paused)`)).toBe(true);
  for (const d of ['A', 'B'] as const) await expect(deck(d)).toBeVisible();
  for (const d of ['A', 'B'] as const) expect((await deckState(d)).loaded).toBe(true);

  // Coming back shows the same page; the small size leaves the decks in view.
  const { url } = (await view())!;
  await tab('Browse').click();
  await expect.poll(async () => (await view())!.visible).toBe(true);
  expect((await view())!.url).toBe(url);
  await toolbar().getByRole('button', { name: 'Show decks' }).click();
  for (const d of ['A', 'B'] as const) await expect(deck(d)).toBeVisible();
  await expect.poll(async () => (await view())!.bounds.height).toBeLessThan(400); // Essentials' decks are shorter than Pro's
  await tab('Queue').click();
  await expect.poll(async () => (await view())!.visible).toBe(false);
});

test('no console errors', () => {
  expect(consoleErrors).toEqual([]);
});

/** Playwright's screenshot leaves the native view out, so each shot is two files: the app and the view. */
async function shoot(name: string): Promise<void> {
  const dir = process.env.YTDJ_SHOT_DIR!;
  await page.screenshot({ path: join(dir, `${name}-app.png`) });
  const png = await app.evaluate(async ({ webContents, session }) => {
    const image = await webContents.getAllWebContents().find((w) => w.session === session.fromPartition('persist:youtube'))!.capturePage();
    return image.toPNG().toString('base64');
  });
  writeFileSync(join(dir, `${name}-youtube.png`), Buffer.from(png, 'base64'));
}

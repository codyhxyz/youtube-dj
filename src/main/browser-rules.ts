// What the embedded YouTube browser may open and accept (no Electron). Also bundled into the YouTube page's preload.
// Unit-tested in tests/unit/main-browser.test.ts.
import type { BrowserBounds, BrowserPick } from '@shared/types';
import { isVideoId, parseYoutubeInput } from './parse';

const MAX_TITLE = 200;
/** Google's sign-in, cookie consent, and the "add a recovery phone" page that can follow a sign-in. */
const GOOGLE_HOSTS = new Set(['accounts.google.com', 'consent.google.com', 'gds.google.com']);

export function isYoutubeHost(host: string): boolean {
  return host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be';
}

/** Where a link goes: into the view, out to the default browser, or nowhere. */
export function routeFor(raw: string): 'view' | 'external' | 'refuse' {
  const url = URL.parse(raw);
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') return 'refuse';
  return isYoutubeHost(url.hostname) || GOOGLE_HOSTS.has(url.hostname) ? 'view' : 'external';
}

/** The video a youtube.com watch, shorts or live URL is for; null for every other page. */
export function videoIdFromUrl(raw: string): string | null {
  const url = URL.parse(raw);
  if (!url || !isYoutubeHost(url.hostname) || !/^\/(watch$|shorts\/|live\/)/.test(url.pathname)) return null;
  const parsed = parseYoutubeInput(raw);
  return parsed?.kind === 'video' ? parsed.id : null;
}

/** "(3) Song - YouTube" → "Song". The number is the unread notification count. */
export function cleanPageTitle(title: string): string {
  return title
    .replace(/^\(\d+\+?\) /, '')
    .replace(/(^| - )YouTube$/, '')
    .trim()
    .slice(0, MAX_TITLE);
}

/** Page CSS pixels → window pixels. */
export function toViewBounds(b: BrowserBounds, zoom: number): BrowserBounds {
  const px = (n: number) => {
    if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid browser bounds: ${JSON.stringify(b)}`);
    return Math.round(n * zoom);
  };
  return { x: px(b.x), y: px(b.y), width: px(b.width), height: px(b.height) };
}

/** Checks a pick sent by the YouTube page's process, which is not trusted. */
export function parsePick(raw: unknown): BrowserPick {
  const { id, title, target } = (raw ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !isVideoId(id)) throw new Error('Invalid pick: not a YouTube video id');
  if (target !== 'A' && target !== 'B' && target !== 'queue') throw new Error('Invalid pick: unknown target');
  const name = typeof title === 'string' ? title.trim().slice(0, MAX_TITLE) : '';
  if (!name) throw new Error('Invalid pick: no title');
  return { id, title: name, target };
}

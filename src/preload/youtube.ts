// Sandboxed preload of the embedded YouTube page: A / B / Queue buttons over the thumbnail under the pointer.
// It lives in the isolated world and exposes nothing to the page. YouTube's class and element names change all
// the time, so a thumbnail is recognised only as a link to a video with the size and shape of one.
import { ipcRenderer } from 'electron';
import { IPC } from '@shared/ipc';
import type { BrowserPick } from '@shared/types';
import { isYoutubeHost, videoIdFromUrl } from '../main/browser-rules';

type Target = BrowserPick['target'];

const CSS = `
:host { all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; }
:host([hidden]) { display: none !important; }
div { position: fixed; display: flex; gap: 4px; }
button {
  all: unset; box-sizing: border-box; height: 30px; min-width: 30px; padding: 0 9px; border-radius: 6px;
  background: #161922; color: #e7e9ee; border: 1px solid currentColor; box-shadow: 0 2px 8px #0009;
  font: 700 13px/1 -apple-system, system-ui, sans-serif; text-align: center; cursor: pointer; user-select: none;
}
button.a { color: #8ea2ff; }
button.b { color: #ff9a76; }
button:hover { background: #2a2f3d; }
button:active { transform: scale(0.94); }
button.sent { background: currentColor; }
button.sent span { color: #161922; }
button.failed { background: #c62f3b; }
button.failed span { color: #fff; }
`;
const BUTTONS: { target: Target; label: string; name: string; className: string }[] = [
  { target: 'A', label: 'A', name: 'Load on deck A', className: 'a' },
  { target: 'B', label: 'B', name: 'Load on deck B', className: 'b' },
  { target: 'queue', label: 'Queue', name: 'Add to the queue', className: '' },
];

const host = document.createElement('div');
const root = host.attachShadow({ mode: 'closed' });
const row = document.createElement('div');
const targets = new Map<Element, Target>();
/** What the buttons are over right now. */
let shown: { id: string; title: string; thumbnail: Element; rect: DOMRect } | null = null;

function build(): void {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];
  for (const { target, label, name, className } of BUTTONS) {
    const button = document.createElement('button');
    const text = document.createElement('span');
    text.textContent = label;
    button.className = className;
    button.title = name;
    button.tabIndex = -1;
    button.append(text);
    targets.set(button, target);
    row.append(button);
  }
  root.append(row);
  host.hidden = true;
}

function isThumbnail(r: DOMRect): boolean {
  return r.width >= 120 && r.height >= 60 && r.width / r.height > 0.4 && r.width / r.height < 2.2;
}

const text = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();

/** The thumbnail's own title, else the text of the nearest link to the same video, else its label, else the id. */
function titleFor(link: HTMLAnchorElement, id: string): string {
  if (text(link.title)) return text(link.title);
  for (let card = link.parentElement; card; card = card.parentElement) {
    for (const other of card.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      if (other === link || videoIdFromUrl(other.href) !== id) continue;
      const rect = other.getBoundingClientRect();
      if (!rect.height || isThumbnail(rect)) continue;
      const title = text(other.title) || text(other.textContent);
      if (title && !/^[\d:]+$/.test(title)) return title; // a bare "3:45" is the duration
    }
  }
  return text(link.getAttribute('aria-label')) || id;
}

function hide(): void {
  shown = null;
  host.hidden = true;
}

/** An ad that loads late pushes the page down under a still pointer. Don't leave the buttons on another video. */
function watchPosition(): void {
  if (!shown) return;
  const now = shown.thumbnail.getBoundingClientRect();
  if (Math.abs(now.left - shown.rect.left) > 1 || Math.abs(now.top - shown.rect.top) > 1) hide();
  else requestAnimationFrame(watchPosition);
}

function contains(r: DOMRect, e: PointerEvent): boolean {
  return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
}

function onMove(e: PointerEvent): void {
  if (!e.isTrusted || e.target === host) return;
  for (const node of e.composedPath()) {
    if (!(node instanceof HTMLAnchorElement)) continue;
    const id = videoIdFromUrl(node.href);
    if (!id) continue;
    // The inline preview that appears over a thumbnail is another link to the same video: leave the buttons be.
    if (id === shown?.id && contains(shown.rect, e)) return;
    // The preview's link can have no height, so look for the thumbnail under it too.
    const thumbnail = document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement && videoIdFromUrl(el.href) === id && isThumbnail(el.getBoundingClientRect()));
    if (!thumbnail) continue;
    const rect = thumbnail.getBoundingClientRect();
    if (!shown) requestAnimationFrame(watchPosition);
    shown = { id, title: titleFor(thumbnail, id), thumbnail, rect };
    row.style.left = `${Math.max(rect.left, 0) + 6}px`;
    row.style.top = `${Math.max(rect.top, 0) + 6}px`;
    host.hidden = false;
    if (!host.isConnected) document.documentElement.append(host);
    return;
  }
  // The preview's own controls are not links, so stay while the pointer is anywhere over the thumbnail.
  if (shown && !contains(shown.rect, e)) hide();
}

async function pick(button: Element, target: Target): Promise<void> {
  if (!shown) return;
  const { id, title } = shown;
  let result = 'sent';
  try {
    await ipcRenderer.invoke(IPC.browserPagePick, { id, title, target } satisfies BrowserPick);
  } catch (e) {
    console.error('[YouTube DJ]', e);
    result = 'failed';
  }
  button.classList.add(result);
  setTimeout(() => button.classList.remove(result), 700);
}

/** Runs on `window` before any of the page's listeners, so a press on our buttons never gets to the page. */
function onPress(e: MouseEvent): void {
  if (e.target !== host) return;
  e.stopImmediatePropagation();
  e.preventDefault(); // also keeps the page's own focus where it was
  if (!e.isTrusted || e.type !== 'click') return;
  const button = root.elementFromPoint(e.clientX, e.clientY)?.closest('button');
  const target = button && targets.get(button);
  if (target) void pick(button, target);
}

if (isYoutubeHost(location.hostname)) {
  build();
  window.addEventListener('pointermove', onMove, { capture: true, passive: true });
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu'] as const) {
    window.addEventListener(type, onPress, true);
  }
  window.addEventListener('scroll', hide, { capture: true, passive: true });
  document.addEventListener('pointerleave', hide);
  navigation.addEventListener('navigate', hide);
}

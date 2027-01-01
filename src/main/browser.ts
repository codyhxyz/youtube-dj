// The embedded YouTube browser: a native view that main lays over the app's page. Rules are in browser-rules.ts.
import { session, shell, WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import { join } from 'node:path';
import { IPC } from '@shared/ipc';
import type { BrowserBounds, BrowserState } from '@shared/types';
import { cleanPageTitle, parsePick, routeFor, toViewBounds, videoIdFromUrl } from './browser-rules';
import { broadcast, handle } from './ipc';

const HOME = 'https://www.youtube.com/';
const PARTITION = 'persist:youtube';
const PAUSE_ALL = `for (const m of document.querySelectorAll('video, audio')) m.pause()`;
const ERR_ABORTED = -3; // a navigation replaced by another one, or one we sent to the default browser
const PRESS_MS = 1000;

/** `hidden` is a test run: always silent, and never opens the default browser. */
export function registerBrowser(win: BrowserWindow, hidden: boolean): void {
  let view: WebContentsView | null = null;
  let visible = false;
  let muted = true;
  let url = '';
  let title = '';
  let error: string | null = null;
  let pressedAt = -Infinity;

  function getState(): BrowserState {
    const wc = view?.webContents;
    const id = error ? null : videoIdFromUrl(url);
    return {
      url,
      loading: wc?.isLoadingMainFrame() ?? false,
      canGoBack: wc?.navigationHistory.canGoBack() ?? false,
      canGoForward: wc?.navigationHistory.canGoForward() ?? false,
      video: id ? { id, title: cleanPageTitle(title) || id } : null,
      muted: muted || hidden,
      error,
    };
  }

  const changed = () => broadcast(IPC.browserState, getState());

  /** The open view's page, for commands that make no sense before the first show(). */
  function page(): WebContents {
    if (!view) throw new Error('The YouTube browser is not open yet');
    return view.webContents;
  }

  function load(wc: WebContents, target: string): void {
    wc.loadURL(target).catch(() => {}); // did-fail-load reports it
  }

  /** Electron has no popup blocker, so this is ours: one press opens one link. Any frame can ask, ads included. */
  function takePress(): boolean {
    const recent = performance.now() - pressedAt < PRESS_MS;
    pressedAt = -Infinity;
    return recent;
  }

  /** Applies routeFor() to a link. True when the view itself should open it. */
  function staysInView(target: string, pressed: boolean): boolean {
    const route = routeFor(target);
    if (route === 'refuse') console.warn(`[browser] refused to open ${target}`);
    if (route === 'external' && !pressed) console.warn(`[browser] blocked a link nobody pressed: ${target}`);
    if (route === 'external' && pressed) {
      if (hidden) console.log(`[browser] would open in the default browser: ${target}`);
      else shell.openExternal(target).catch((e: unknown) => console.error(`[browser] could not open ${target}:`, e));
    }
    return route === 'view';
  }

  function pause(wc: WebContents): void {
    wc.mainFrame.executeJavaScript(PAUSE_ALL).catch((e: unknown) => console.error('[browser] could not pause the page:', e));
  }

  /** A click in the view gives it the keyboard, and hiding it doesn't take that back. The deck shortcuts need it. */
  function returnKeyboard(wc: WebContents): void {
    if (wc.isFocused()) win.webContents.focus();
  }

  function create(): WebContentsView {
    const ses = session.fromPartition(PARTITION);
    ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    // Otherwise any frame can put a save dialog over the app.
    ses.on('will-download', (e, item) => {
      e.preventDefault();
      console.warn(`[browser] refused to download ${item.getURL()}`);
    });

    const v = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        preload: join(import.meta.dirname, '../preload/youtube.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        focusOnNavigation: false, // a page load must not take the keyboard from the deck shortcuts
      },
    });
    const wc = v.webContents;
    wc.setAudioMuted(muted || hidden);

    // These two events see every frame; 'input-event' would miss clicks inside ads.
    wc.on('before-mouse-event', (_e, mouse) => {
      if (mouse.type === 'mouseUp') pressedAt = performance.now();
    });
    wc.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && (input.key === 'Enter' || input.key === ' ')) pressedAt = performance.now();
    });
    wc.on('will-navigate', (e) => {
      if (!staysInView(e.url, takePress())) e.preventDefault();
    });
    // The links in a description go through youtube.com/redirect, whose load already used up the press.
    wc.on('will-redirect', (e) => {
      if (e.isMainFrame && !staysInView(e.url, true)) e.preventDefault();
    });
    wc.setWindowOpenHandler((d) => {
      if (!takePress()) console.warn(`[browser] blocked a window nobody pressed for: ${d.url}`);
      else if (staysInView(d.url, true)) load(wc, d.url);
      return { action: 'deny' };
    });
    // Without this, a half-written comment makes Electron drop every navigation without a word.
    wc.on('will-prevent-unload', (e) => e.preventDefault());

    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return;
      error = null;
      changed();
    });
    wc.on('did-navigate', (_e, to) => {
      url = to;
      title = '';
      changed();
    });
    wc.on('did-navigate-in-page', (_e, to, isMainFrame) => {
      if (!isMainFrame) return;
      // YouTube changes the URL first and the title later; until then it is the last video's title.
      if (videoIdFromUrl(to) !== videoIdFromUrl(url)) title = '';
      url = to;
      changed();
    });
    wc.on('page-title-updated', (_e, t, explicit) => {
      if (explicit) title = t; // otherwise it is only the URL
      changed();
    });
    wc.on('did-start-loading', changed);
    wc.on('did-stop-loading', changed);
    wc.on('did-fail-load', (_e, code, description, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === ERR_ABORTED) return;
      url = failedUrl;
      error = description || `Error ${code}`;
      changed();
    });
    wc.on('render-process-gone', (_e, d) => {
      error = `The YouTube page stopped: ${d.reason} (exit code ${d.exitCode})`;
      changed();
    });

    // A page that finishes loading after hide() must not start playing unseen.
    wc.on('media-started-playing', () => {
      if (!visible) pause(wc);
    });
    // The app menu's Cmd+R would reload the whole app, stopping both decks. Here it means this page.
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown' || !input.meta || input.key.toLowerCase() !== 'r') return;
      e.preventDefault();
      wc.reload();
    });

    // Scoped to this page's process. handle() in ipc.ts refuses it everything else.
    wc.ipc.handle(IPC.browserPagePick, (e, raw: unknown) => {
      if (e.senderFrame !== wc.mainFrame) throw new Error('Invalid pick: not from the page itself');
      win.webContents.send(IPC.browserPick, parsePick(raw));
      returnKeyboard(wc);
    });
    return v;
  }

  function show(bounds: BrowserBounds): void {
    const rect = toViewBounds(bounds, win.webContents.getZoomFactor());
    const first = !view;
    view ??= create();
    view.setBounds(rect);
    view.setVisible(true);
    visible = true;
    if (!first) return;
    win.contentView.addChildView(view);
    load(view.webContents, HOME);
  }

  function hide(): void {
    if (!view || !visible) return;
    visible = false;
    const wc = view.webContents;
    returnKeyboard(wc);
    view.setVisible(false);
    if (!wc.isCrashed()) pause(wc);
  }

  handle(IPC.browserShow, (_e, bounds: BrowserBounds) => show(bounds));
  handle(IPC.browserHide, hide);
  handle(IPC.browserBack, () => page().navigationHistory.goBack());
  handle(IPC.browserForward, () => page().navigationHistory.goForward());
  handle(IPC.browserReload, () => page().reload());
  handle(IPC.browserHome, () => load(page(), HOME));
  handle(IPC.browserSetMuted, (_e, next: boolean) => {
    muted = next;
    view?.webContents.setAudioMuted(muted || hidden);
    changed();
  });
  handle(IPC.browserGetState, getState);

  win.webContents.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) hide();
  });
  // Electron leaves a view's page running when its window closes.
  win.on('closed', () => view?.webContents.close());
}

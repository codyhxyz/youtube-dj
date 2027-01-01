// The embedded YouTube browser: where its native view sits, and turning a picked video into a track.
import type { YtdjBrowserApi } from '@shared/ipc';
import type { BrowserBounds, CachedTrack, PickedVideo, TrackMeta } from '@shared/types';
import { errorMessage } from '../ui/format';
import { services } from './services';
import { useApp } from './store';

/** The saved track, or a stand-in built from the page's own title until the download brings the real metadata. */
export function pickedTrack(library: Record<string, CachedTrack>, { id, title }: PickedVideo): TrackMeta {
  return (
    library[id] ?? {
      id,
      title,
      channel: '',
      durationSec: null,
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
      url: `https://www.youtube.com/watch?v=${id}`,
    }
  );
}

/** Whole pixels, rounded edge by edge so the view meets its neighbours exactly. Null when there is no area to show. */
export function viewBounds(r: { left: number; top: number; right: number; bottom: number }): BrowserBounds | null {
  const x = Math.round(r.left);
  const y = Math.round(r.top);
  const width = Math.round(r.right) - x;
  const height = Math.round(r.bottom) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

const sameBounds = (a: BrowserBounds | null, b: BrowserBounds | null) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);

/** Returns a function that puts the view at `bounds`, or hides it for null. Calls main only on a change. */
export function createViewPlacer(browser: Pick<YtdjBrowserApi, 'show' | 'hide'>, onError: (what: 'show' | 'hide', e: unknown) => void) {
  let wanted: BrowserBounds | null = null;
  const hide = () => browser.hide().catch((e) => onError('hide', e));
  return (bounds: BrowserBounds | null): void => {
    if (sameBounds(bounds, wanted)) return;
    wanted = bounds;
    if (!bounds) {
      void hide();
      return;
    }
    browser.show(bounds).then(
      // The first show() creates the view; if the tab was left meanwhile, it may have missed the hide().
      () => {
        if (!wanted) void hide();
      },
      (e) => onError('show', e),
    );
  };
}

// One native view, so one placer, shared by every mount of <Browse />.
let placer: ReturnType<typeof createViewPlacer> | null = null;

export function placeView(bounds: BrowserBounds | null): void {
  placer ??= createViewPlacer(services().ytdj.browser, (what, e) => {
    if (what === 'show') useApp.setState({ browserShowError: errorMessage(e) });
    else useApp.setState({ engineError: `Hiding YouTube failed: ${errorMessage(e)}` });
  });
  placer(bounds);
}

/** Runs a toolbar command; a failure goes to the banner. */
export function browserCommand(run: (b: YtdjBrowserApi) => Promise<void>): void {
  run(services().ytdj.browser).catch((e) => useApp.setState({ engineError: `YouTube browser: ${errorMessage(e)}` }));
}

/** Clearing the show error makes <Browse /> place the view again; a page error needs the page reloaded. */
export function retryBrowser(): void {
  const { browserShowError } = useApp.getState();
  if (browserShowError) useApp.setState({ browserShowError: null });
  else browserCommand((b) => b.reload());
}

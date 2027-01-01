// The window.ytdj API (preload) and the IPC channel names it uses. See spec.md §3.1.
import type {
  BrowserBounds,
  BrowserPick,
  BrowserState,
  CachedTrack,
  DownloadProgress,
  Settings,
  ToolStatus,
  TrackMeta,
  TrackPatch,
} from './types';

export interface YtdjApi {
  /** YouTube search via yt-dlp `ytsearchN:`. */
  search(query: string, limit?: number): Promise<TrackMeta[]>;
  /** Watch URL, youtu.be, shorts, music.youtube.com, playlist URL or bare id → one or many tracks. */
  resolve(input: string): Promise<TrackMeta[]>;
  /** Idempotent. Resolves when the audio is on disk; rejects with yt-dlp's stderr on failure. */
  download(meta: TrackMeta): Promise<CachedTrack>;
  onDownloadProgress(cb: (p: DownloadProgress) => void): () => void;
  /** URL the renderer can fetch() to get the cached audio bytes. Synchronous. */
  audioUrl(id: string): string;

  listLibrary(): Promise<CachedTrack[]>;
  updateTrack(id: string, patch: TrackPatch): Promise<CachedTrack>;
  removeTrack(id: string): Promise<void>;

  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;

  /** Saves to ~/Music/YouTube DJ/Recordings/<name>; returns absolute path. */
  saveRecording(data: ArrayBuffer, fileName: string): Promise<string>;
  revealInFinder(path: string): Promise<void>;

  toolStatus(): Promise<ToolStatus>;
  onToolStatus(cb: (s: ToolStatus) => void): () => void;
  /** Force a yt-dlp update check now. */
  updateTools(): Promise<ToolStatus>;

  /** The embedded YouTube browser: a native view that main lays over the page, above all HTML. */
  browser: YtdjBrowserApi;

  /** True when launched with YTDJ_TEST=1 (enables window.__ytdjTest hooks in the renderer). */
  isTest: boolean;
}

export interface YtdjBrowserApi {
  /** Shows the view at `bounds`, creating it and opening YouTube the first time. Call again to move it. */
  show(bounds: BrowserBounds): Promise<void>;
  /** Hides the view and pauses whatever it was playing. The page stays where it was. */
  hide(): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  /** YouTube's front page. */
  home(): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  getState(): Promise<BrowserState>;
  onState(cb: (s: BrowserState) => void): () => void;
  /** The A / B / Queue buttons that the view shows over a video's thumbnail. */
  onPick(cb: (p: BrowserPick) => void): () => void;
}

export const AUDIO_SCHEME = 'ytdj-audio';

export const IPC = {
  search: 'ytdj:search',
  resolve: 'ytdj:resolve',
  download: 'ytdj:download',
  downloadProgress: 'ytdj:download-progress',
  listLibrary: 'ytdj:list-library',
  updateTrack: 'ytdj:update-track',
  removeTrack: 'ytdj:remove-track',
  getSettings: 'ytdj:get-settings',
  setSettings: 'ytdj:set-settings',
  saveRecording: 'ytdj:save-recording',
  revealInFinder: 'ytdj:reveal-in-finder',
  toolStatus: 'ytdj:tool-status',
  toolStatusChanged: 'ytdj:tool-status-changed',
  updateTools: 'ytdj:update-tools',
  browserShow: 'ytdj:browser-show',
  browserHide: 'ytdj:browser-hide',
  browserBack: 'ytdj:browser-back',
  browserForward: 'ytdj:browser-forward',
  browserReload: 'ytdj:browser-reload',
  browserHome: 'ytdj:browser-home',
  browserSetMuted: 'ytdj:browser-set-muted',
  browserGetState: 'ytdj:browser-get-state',
  browserState: 'ytdj:browser-state',
  browserPick: 'ytdj:browser-pick',
  /** YouTube page preload → main. Main checks the sender and the id before passing it on as browserPick. */
  browserPagePick: 'ytdj:browser-page-pick',
} as const;

declare global {
  interface Window {
    ytdj: YtdjApi;
  }
}

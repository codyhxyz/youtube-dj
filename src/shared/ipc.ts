// The window.ytdj API (preload) and the IPC channel names it uses. See spec.md §3.1.
import type {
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

  /** True when launched with YTDJ_TEST=1 (enables window.__ytdjTest hooks in the renderer). */
  isTest: boolean;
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
} as const;

declare global {
  interface Window {
    ytdj: YtdjApi;
  }
}

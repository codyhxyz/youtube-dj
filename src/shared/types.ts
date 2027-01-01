// Shared data types: main <-> preload <-> renderer. See spec.md §3.1.

export type DeckId = 'A' | 'B';

/** A YouTube video as returned by search / resolve. */
export interface TrackMeta {
  /** 11-char YouTube video id. */
  id: string;
  title: string;
  channel: string;
  durationSec: number | null;
  thumbnailUrl: string | null;
  /** Canonical watch URL. */
  url: string;
}

export type Mode = 'major' | 'minor';

export interface MusicalKey {
  /** Pitch class of the tonic, 0 = C … 11 = B. */
  tonic: number;
  mode: Mode;
  /** Camelot code, e.g. "8B" (C major), "8A" (A minor). */
  camelot: string;
  /** 0..1 — how much the best profile beat the runner-up. */
  confidence: number;
}

/** Expensive-ish, user-overridable analysis. Persisted per track. */
export interface TrackAnalysis {
  /** Bump when the analysis algorithm changes so stale results are recomputed. */
  version: number;
  bpm: number | null;
  /** Time (s) of the first downbeat-ish beat; the grid is firstBeatSec + n * 60/bpm. */
  firstBeatSec: number | null;
  key: MusicalKey | null;
}

/** Cheap to recompute; never persisted. 150 bins per second. */
export interface WaveformData {
  binsPerSecond: number;
  length: number;
  /** Peak |amplitude| per bin, 0..255. */
  peak: Uint8Array;
  /** Band energies per bin, 0..255 (normalized per track). */
  low: Uint8Array;
  mid: Uint8Array;
  high: Uint8Array;
}

export interface HotCue {
  /** 0..7 */
  index: number;
  timeSec: number;
}

export interface CachedTrack extends TrackMeta {
  /** File name inside userData/cache. */
  fileName: string;
  bytes: number;
  addedAt: number;
  lastPlayedAt: number | null;
  analysis: TrackAnalysis | null;
  hotCues: HotCue[];
  cuePointSec: number;
}

export type TrackPatch = Partial<Pick<CachedTrack, 'analysis' | 'hotCues' | 'cuePointSec' | 'lastPlayedAt'>>;

export type TempoRange = 8 | 16 | 50;
export type CrossfaderCurve = 'smooth' | 'cut';

/** How much of the app is on screen. */
export type View = 'essentials' | 'pro';

export interface Settings {
  view: View;
  mainOutputDeviceId: string;
  cueOutputDeviceId: string | null;
  tempoRange: TempoRange;
  keyLockDefault: boolean;
  quantize: boolean;
  crossfaderCurve: CrossfaderCurve;
  /** P2: MIDI learn mappings, opaque to main. */
  midiMappings: Record<string, string>;
}

export interface DownloadProgress {
  id: string;
  phase: 'queued' | 'downloading' | 'done' | 'error';
  /** 0..100 */
  percent: number;
  /** Bytes/s if known. */
  speed: number | null;
  error?: string;
}

export interface ToolStatus {
  ytdlp: { path: string | null; version: string | null; lastUpdateCheck: number | null; updating: boolean };
  jsRuntime: { name: string | null; path: string | null; version: string | null };
  ready: boolean;
  /** Human-readable error if not ready (shown in the UI verbatim). */
  error: string | null;
}

/** Where the embedded YouTube browser sits, in CSS pixels of the app window's page. */
export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A video picked in the embedded browser. The title is the page's own text; the download brings the real metadata. */
export interface PickedVideo {
  id: string;
  title: string;
}

export interface BrowserPick extends PickedVideo {
  target: DeckId | 'queue';
}

export interface BrowserState {
  /** '' until the browser is first shown. */
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The video whose page is open, if any. */
  video: PickedVideo | null;
  /** Starts true, so a page never plays over the mix. */
  muted: boolean;
  /** Why the page failed to load, verbatim. */
  error: string | null;
}

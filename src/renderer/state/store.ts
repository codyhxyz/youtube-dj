// UI state (zustand). The audio engine stays the source of truth for transport; deck and mixer
// snapshots here are mirrored from engine subscriptions so React can render them.
import { create } from 'zustand';
import type { BrowserState, CachedTrack, DeckId, DownloadProgress, Settings, ToolStatus, TrackMeta } from '@shared/types';
import type { DeckState, MixerState } from '../audio/api';
import type { SortDir, SortKey } from './library';

export type LoadPhase = 'idle' | 'downloading' | 'decoding' | 'analyzing' | 'ready' | 'error';

export interface DeckLoad {
  meta: TrackMeta | null;
  phase: LoadPhase;
  error: string | null;
}

export type LibraryTab = 'results' | 'collection' | 'queue' | 'browse';

export interface RecordingUi {
  active: boolean;
  /** performance.now() when recording started. */
  startedAt: number | null;
  saving: boolean;
  savedPath: string | null;
  error: string | null;
}

export interface OutputsUi {
  devices: { deviceId: string; label: string }[];
  error: string | null;
}

export interface AppState {
  audioState: AudioContextState;
  decks: Record<DeckId, DeckState>;
  mixer: MixerState;
  deckLoad: Record<DeckId, DeckLoad>;
  /** Engine errors per deck (e.g. sync without a grid), shown inline on the deck. */
  deckErrors: Record<DeckId, string | null>;
  /** A link dropped on the deck is being looked up. */
  openingLink: Record<DeckId, boolean>;
  engineError: string | null;

  library: Record<string, CachedTrack>;
  results: TrackMeta[];
  resultsQuery: string;
  searchBusy: boolean;
  searchError: string | null;
  queue: TrackMeta[];
  tab: LibraryTab;
  sort: { key: SortKey; dir: SortDir };
  downloads: Record<string, DownloadProgress>;

  /** The embedded YouTube browser, mirrored from main. */
  browser: BrowserState;
  /** Why main could not show the browser's view. Page load errors are in browser.error. */
  browserShowError: string | null;
  /** Browse covers the decks and mixer; off, it fits the normal library strip. */
  browseTall: boolean;

  tool: ToolStatus | null;
  toolBannerDismissed: boolean;
  settings: Settings;
  recording: RecordingUi;
  outputs: OutputsUi;
  /** Seconds of (real) time visible across the zoomed waveform. */
  zoomSec: number;
}

export const emptyLoad: DeckLoad = { meta: null, phase: 'idle', error: null };

export const useApp = create<AppState>(() => ({
  audioState: 'suspended',
  // Seeded by bindEngine() before the first render of <App />.
  decks: null as unknown as Record<DeckId, DeckState>,
  mixer: null as unknown as MixerState,
  deckLoad: { A: emptyLoad, B: emptyLoad },
  deckErrors: { A: null, B: null },
  openingLink: { A: false, B: false },
  engineError: null,

  library: {},
  results: [],
  resultsQuery: '',
  searchBusy: false,
  searchError: null,
  queue: [],
  tab: 'results',
  sort: { key: 'added', dir: 'desc' },
  downloads: {},

  // Seeded by bindServices(), like the decks.
  browser: null as unknown as BrowserState,
  browserShowError: null,
  browseTall: true,

  tool: null,
  toolBannerDismissed: false,
  settings: null as unknown as Settings,
  recording: { active: false, startedAt: null, saving: false, savedPath: null, error: null },
  outputs: { devices: [], error: null },
  zoomSec: 8,
}));

export function setDeckLoad(deck: DeckId, patch: Partial<DeckLoad>): void {
  useApp.setState((s) => ({ deckLoad: { ...s.deckLoad, [deck]: { ...s.deckLoad[deck], ...patch } } }));
}

export function setDeckError(deck: DeckId, message: string | null): void {
  useApp.setState((s) => ({ deckErrors: { ...s.deckErrors, [deck]: message } }));
}

export function upsertTrack(t: CachedTrack): void {
  useApp.setState((s) => ({ library: { ...s.library, [t.id]: t } }));
}

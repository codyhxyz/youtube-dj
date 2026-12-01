// Load flow (spec §3): download → fetch → decode → deck.load → progressive analysis → persist.
// Every failure lands inline on the deck with the real message.
import type { DeckId, TrackMeta } from '@shared/types';
import { ANALYSIS_VERSION } from '../analysis/api';
import { errorMessage } from '../ui/format';
import { services } from './services';
import { setDeckError, setDeckLoad, upsertTrack, useApp } from './store';
import { clearWaveform, setWaveform } from './waveforms';

const loadTokens: Record<DeckId, number> = { A: 0, B: 0 };

/** Starts (or joins) a download and returns the cached track. Progress arrives via onDownloadProgress. */
export async function ensureDownloaded(meta: TrackMeta) {
  const { ytdj } = services();
  useApp.setState((s) => ({
    downloads: s.downloads[meta.id]?.phase === 'downloading' ? s.downloads : { ...s.downloads, [meta.id]: { id: meta.id, phase: 'queued', percent: 0, speed: null } },
  }));
  try {
    const cached = await ytdj.download(meta);
    upsertTrack(cached);
    useApp.setState((s) => ({ downloads: { ...s.downloads, [meta.id]: { id: meta.id, phase: 'done', percent: 100, speed: null } } }));
    return cached;
  } catch (e) {
    const error = errorMessage(e);
    useApp.setState((s) => ({ downloads: { ...s.downloads, [meta.id]: { id: meta.id, phase: 'error', percent: 0, speed: null, error } } }));
    throw e;
  }
}

export async function loadTrack(deck: DeckId, meta: TrackMeta): Promise<void> {
  const { engine, ytdj, analyze } = services();
  const token = ++loadTokens[deck];
  const stale = () => loadTokens[deck] !== token;
  setDeckError(deck, null);
  setDeckLoad(deck, { meta, phase: 'downloading', error: null });

  let step = 'Download';
  try {
    const cached = await ensureDownloaded(meta);
    if (stale()) return;

    step = 'Fetch';
    setDeckLoad(deck, { meta: cached, phase: 'decoding' });
    const res = await fetch(ytdj.audioUrl(meta.id));
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} for ${ytdj.audioUrl(meta.id)}`);
    const bytes = await res.arrayBuffer();
    step = 'Decode';
    const buffer = await engine.decode(bytes);
    if (stale()) return;

    step = 'Deck load';
    clearWaveform(deck);
    await engine.decks[deck].load(meta.id, buffer, {
      analysis: cached.analysis,
      hotCues: cached.hotCues,
      cuePointSec: cached.cuePointSec,
    });
    if (stale()) return;

    step = 'Analysis';
    setDeckLoad(deck, { phase: 'analyzing' });
    const haveCurrent = cached.analysis?.version === ANALYSIS_VERSION;
    const result = await analyze(
      buffer,
      (w) => {
        if (!stale()) setWaveform(deck, meta.id, w);
      },
      { waveformOnly: haveCurrent },
    );
    if (!stale()) {
      setWaveform(deck, meta.id, result.waveform);
      if (!haveCurrent && result.analysis) engine.decks[deck].setAnalysis(result.analysis);
    }

    step = 'Save';
    const patch = haveCurrent || !result.analysis ? { lastPlayedAt: Date.now() } : { analysis: result.analysis, lastPlayedAt: Date.now() };
    upsertTrack(await ytdj.updateTrack(meta.id, patch));
    if (!stale()) setDeckLoad(deck, { phase: 'ready' });
  } catch (e) {
    if (stale()) return;
    setDeckLoad(deck, { phase: 'error', error: `${step} failed: ${errorMessage(e)}` });
  }
}

/** Persists hot cue / cue point edits from deck state back to the library, debounced per deck. */
export function watchDeckPersistence(deck: DeckId): () => void {
  const { engine, ytdj } = services();
  let baseline: { trackId: string | null; cues: string; cue: number } = { trackId: null, cues: '[]', cue: 0 };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: (() => void) | null = null;

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const run = pending;
    pending = null;
    run?.();
  };

  const unsubscribe = engine.decks[deck].subscribe((s) => {
    const cues = JSON.stringify(s.hotCues);
    if (s.trackId !== baseline.trackId) {
      // Track changed: save the previous track's pending edits now; the new track's cues came from the library.
      flush();
      baseline = { trackId: s.trackId, cues, cue: s.cuePointSec };
      return;
    }
    if (!s.trackId || (cues === baseline.cues && s.cuePointSec === baseline.cue)) return;
    const trackId = s.trackId;
    const hotCues = s.hotCues;
    const cuePointSec = s.cuePointSec;
    baseline = { trackId, cues, cue: cuePointSec };
    pending = () => {
      ytdj.updateTrack(trackId, { hotCues, cuePointSec }).then(upsertTrack, (e) => setDeckError(deck, `Saving cues failed: ${errorMessage(e)}`));
    };
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 600);
  });
  return () => {
    flush();
    unsubscribe();
  };
}

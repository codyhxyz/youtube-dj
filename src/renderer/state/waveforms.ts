// Waveform peaks per deck. Kept outside React/zustand: canvases read this every frame.
import type { DeckId, WaveformData } from '@shared/types';

interface Entry {
  trackId: string;
  data: WaveformData;
}

const entries: Record<DeckId, Entry | null> = { A: null, B: null };
let version = 0;

export function setWaveform(deck: DeckId, trackId: string, data: WaveformData): void {
  entries[deck] = { trackId, data };
  version++;
}

export function clearWaveform(deck: DeckId): void {
  entries[deck] = null;
  version++;
}

/** The waveform for a deck, only if it belongs to the track the deck has loaded. */
export function getWaveform(deck: DeckId, trackId: string | null): WaveformData | null {
  const e = entries[deck];
  return e && trackId && e.trackId === trackId ? e.data : null;
}

/** Bumps on every change, so canvases know when to re-render cached images. */
export function waveformVersion(): number {
  return version;
}

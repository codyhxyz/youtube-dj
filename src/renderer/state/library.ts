// Pure helpers for library lists and the key-match reference deck.
import type { CachedTrack, DeckId, MusicalKey } from '@shared/types';

export type SortKey = 'added' | 'title' | 'bpm' | 'key';
export type SortDir = 'asc' | 'desc';

function camelotRank(key: MusicalKey | null | undefined): number | null {
  if (!key) return null;
  const m = /^(\d+)([AB])$/.exec(key.camelot);
  if (!m) return null;
  return Number(m[1]) * 2 + (m[2] === 'B' ? 1 : 0);
}

/** Sorts a copy. Tracks missing the sort field always go last, whatever the direction. */
export function sortTracks(tracks: readonly CachedTrack[], key: SortKey, dir: SortDir): CachedTrack[] {
  const sign = dir === 'asc' ? 1 : -1;
  const field = (t: CachedTrack): number | string | null => {
    switch (key) {
      case 'added':
        return t.addedAt;
      case 'title':
        return t.title.toLocaleLowerCase();
      case 'bpm':
        return t.analysis?.bpm ?? null;
      case 'key':
        return camelotRank(t.analysis?.key);
    }
  };
  return [...tracks].sort((a, b) => {
    const x = field(a);
    const y = field(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    if (typeof x === 'string' && typeof y === 'string') return sign * x.localeCompare(y);
    return sign * ((x as number) - (y as number));
  });
}

/** The first deck with nothing on it and nothing on the way (a failed load leaves a deck free), or null. */
export function freeDeck(decks: Record<DeckId, { loaded: boolean }>, loads: Record<DeckId, { phase: string }>): DeckId | null {
  const free = (d: DeckId) => !decks[d].loaded && (loads[d].phase === 'idle' || loads[d].phase === 'error');
  return free('A') ? 'A' : free('B') ? 'B' : null;
}

export interface DeckSnapshot {
  playing: boolean;
  effectiveKey: MusicalKey | null;
}

/**
 * The deck whose effective key the library matches against: the playing deck; if both play,
 * the one the crossfader favors (center → A). Null when nothing plays.
 */
export function referenceDeck(decks: Record<DeckId, DeckSnapshot>, crossfader: number): DeckId | null {
  const a = decks.A.playing;
  const b = decks.B.playing;
  if (a && b) return crossfader > 0 ? 'B' : 'A';
  if (a) return 'A';
  if (b) return 'B';
  return null;
}

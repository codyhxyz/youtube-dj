import { describe, expect, it } from 'vitest';
import type { CachedTrack, MusicalKey } from '../../src/shared/types';
import { freeDeck, referenceDeck, sortTracks } from '../../src/renderer/state/library';

const key = (camelot: string): MusicalKey => ({ tonic: 0, mode: camelot.endsWith('A') ? 'minor' : 'major', camelot, confidence: 1 });
function track(id: string, title: string, addedAt: number, bpm: number | null, camelot: string | null): CachedTrack {
  return {
    id, title, channel: 'c', durationSec: 200, thumbnailUrl: null, url: '', fileName: '', bytes: 0, addedAt, lastPlayedAt: null,
    analysis: bpm == null && camelot == null ? null : { version: 1, bpm, firstBeatSec: 0, key: camelot ? key(camelot) : null },
    hotCues: [], cuePointSec: 0,
  };
}

const list = [track('a', 'beta', 3, 128, '8A'), track('b', 'Alpha', 1, 122, '12B'), track('c', 'gamma', 2, null, null), track('d', 'delta', 4, 174, '1A')];

describe('sortTracks', () => {
  it('by title, case-insensitive', () => {
    expect(sortTracks(list, 'title', 'asc').map((t) => t.id)).toEqual(['b', 'a', 'd', 'c']);
  });
  it('by bpm with missing values last in both directions', () => {
    expect(sortTracks(list, 'bpm', 'asc').map((t) => t.id)).toEqual(['b', 'a', 'd', 'c']);
    expect(sortTracks(list, 'bpm', 'desc').map((t) => t.id)).toEqual(['d', 'a', 'b', 'c']);
  });
  it('by camelot wheel order', () => {
    expect(sortTracks(list, 'key', 'asc').map((t) => t.id)).toEqual(['d', 'a', 'b', 'c']);
  });
  it('by added, newest first, without mutating', () => {
    expect(sortTracks(list, 'added', 'desc').map((t) => t.id)).toEqual(['d', 'a', 'c', 'b']);
    expect(list[0].id).toBe('a');
  });
});

describe('referenceDeck', () => {
  const d = (playing: boolean) => ({ playing, effectiveKey: null });
  it('picks the playing deck, or the crossfader side when both play', () => {
    expect(referenceDeck({ A: d(false), B: d(false) }, 0)).toBeNull();
    expect(referenceDeck({ A: d(true), B: d(false) }, 1)).toBe('A');
    expect(referenceDeck({ A: d(false), B: d(true) }, -1)).toBe('B');
    expect(referenceDeck({ A: d(true), B: d(true) }, 0)).toBe('A');
    expect(referenceDeck({ A: d(true), B: d(true) }, 0.3)).toBe('B');
  });
});

describe('freeDeck', () => {
  const pick = (a: [boolean, string], b: [boolean, string]) =>
    freeDeck({ A: { loaded: a[0] }, B: { loaded: b[0] } }, { A: { phase: a[1] }, B: { phase: b[1] } });
  it.each([
    ['both empty', [false, 'idle'], [false, 'idle'], 'A'],
    ['A loaded', [true, 'ready'], [false, 'idle'], 'B'],
    ['A still downloading', [false, 'downloading'], [false, 'idle'], 'B'],
    ['A failed with nothing on it', [false, 'error'], [true, 'ready'], 'A'],
    ['A failed but keeps its old track', [true, 'error'], [true, 'ready'], null],
    ['both loaded', [true, 'ready'], [true, 'ready'], null],
  ] as [string, [boolean, string], [boolean, string], string | null][])('%s', (_name, a, b, want) => {
    expect(pick(a, b)).toBe(want);
  });
});

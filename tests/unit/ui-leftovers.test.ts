import { describe, expect, it } from 'vitest';
import { leftovers } from '../../src/renderer/state/leftovers';

const flat = { trim: 0, eqHigh: 0, eqMid: 0, eqLow: 0, filter: 0, fader: 1, cue: false };
const loop = { startSec: 0, endSec: 2, active: true, beats: 4 };

describe('leftovers', () => {
  it('is empty when nothing hidden changes the sound', () => {
    expect(leftovers({ loop: null, keyLock: true }, { ...flat, fader: 0.5, cue: true })).toEqual([]);
    expect(leftovers({ loop: { ...loop, active: false }, keyLock: true }, flat)).toEqual([]);
  });
  it('names everything that does', () => {
    expect(leftovers({ loop, keyLock: false }, { ...flat, trim: 2, eqLow: -Infinity, filter: 0.3 })).toEqual(['trim', 'EQ', 'filter', 'loop', 'key lock off']);
  });
});

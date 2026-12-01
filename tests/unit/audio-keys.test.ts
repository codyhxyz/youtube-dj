import { describe, expect, it } from 'vitest';
import type { Mode, MusicalKey } from '../../src/shared/types';
import { camelotCode, camelotRelation, effectiveSemis, isCompatible, keyName, keySyncShift, makeKey, transposeKey } from '../../src/renderer/audio/keys';

const key = (tonic: number, mode: Mode): MusicalKey => makeKey(tonic, mode, 0.5);

describe('Camelot codes', () => {
  it('maps the whole wheel', () => {
    const major = ['8B', '3B', '10B', '5B', '12B', '7B', '2B', '9B', '4B', '11B', '6B', '1B'];
    const minor = ['5A', '12A', '7A', '2A', '9A', '4A', '11A', '6A', '1A', '8A', '3A', '10A'];
    for (let t = 0; t < 12; t++) {
      expect(camelotCode(t, 'major')).toBe(major[t]);
      expect(camelotCode(t, 'minor')).toBe(minor[t]);
    }
  });
  it('names keys', () => {
    expect(keyName(0, 'major')).toBe('C');
    expect(keyName(9, 'minor')).toBe('Am');
    expect(keyName(6, 'minor')).toBe('F#m');
  });
});

describe('transposeKey', () => {
  it('moves tonic and Camelot code, keeping the mode', () => {
    expect(transposeKey(key(0, 'major'), 2)).toMatchObject({ tonic: 2, mode: 'major', camelot: '10B' });
    expect(transposeKey(key(9, 'minor'), -12)).toMatchObject({ tonic: 9, camelot: '8A' });
    expect(transposeKey(key(11, 'major'), 1)).toMatchObject({ tonic: 0, camelot: '8B' });
  });
  it('rounds fractional shifts to the nearest semitone', () => {
    expect(transposeKey(key(0, 'major'), 0.49).tonic).toBe(0);
    expect(transposeKey(key(0, 'major'), 0.51).tonic).toBe(1);
    expect(transposeKey(key(0, 'major'), -0.51).tonic).toBe(11);
    expect(transposeKey(key(0, 'major'), 12 * Math.log2(1.08)).tonic).toBe(1); // +1.33 st
  });
});

describe('compatibility', () => {
  it('same, ±1 same letter, relative major/minor', () => {
    expect(camelotRelation('8A', '8A')).toBe('same');
    expect(camelotRelation('8A', '8B')).toBe('compatible');
    expect(camelotRelation('8A', '9A')).toBe('compatible');
    expect(camelotRelation('8A', '7A')).toBe('compatible');
    expect(camelotRelation('12B', '1B')).toBe('compatible');
    expect(camelotRelation('1A', '12A')).toBe('compatible');
    expect(camelotRelation('8A', '9B')).toBeNull();
    expect(camelotRelation('8A', '10A')).toBeNull();
    expect(isCompatible(key(0, 'major'), key(9, 'minor'))).toBe(true); // C / Am
    expect(isCompatible(key(0, 'major'), key(7, 'major'))).toBe(true); // C / G
    expect(isCompatible(key(0, 'major'), key(2, 'major'))).toBe(false); // C / D
  });
  it('rejects garbage codes loudly', () => {
    expect(() => camelotRelation('13A', '1A')).toThrow();
  });
});

describe('keySyncShift', () => {
  it('already the same key → 0', () => {
    expect(keySyncShift(key(0, 'major'), key(0, 'major'), 0)).toBe(0);
  });
  it('already compatible → 0 (G vs C needs no shift)', () => {
    expect(keySyncShift(key(7, 'major'), key(0, 'major'), 0)).toBe(0);
  });
  it('picks the smallest shift into a compatible key', () => {
    // D major vs C major: −2 reaches C itself; nothing within ±1 is compatible (C#/Db = 3B, Eb = 5B).
    expect(keySyncShift(key(2, 'major'), key(0, 'major'), 0)).toBe(-2);
    // C# major vs C major: −1 reaches C.
    expect(keySyncShift(key(1, 'major'), key(0, 'major'), 0)).toBe(-1);
    // F# major (2B) vs C major (8B): −1 → F (7B) and +1 → G (9B) are both neighbours of 8B.
    expect(Math.abs(keySyncShift(key(6, 'major'), key(0, 'major'), 0)!)).toBe(1);
  });
  it('minor vs major uses the relative key and its neighbours', () => {
    // E minor (9A) vs C major (8B): the only minor key compatible with 8B is its relative, A minor (8A).
    // Em → Am is +5 (or −7, out of range).
    const mine = key(4, 'minor');
    const other = key(0, 'major');
    const s = keySyncShift(mine, other, 0)!;
    expect(s).toBe(5);
    expect(transposeKey(mine, s).camelot).toBe('8A');
  });
  it('brute force: always compatible, always minimal, always within ±6', () => {
    for (let mt = 0; mt < 12; mt++)
      for (const mm of ['major', 'minor'] as const)
        for (let ot = 0; ot < 12; ot++)
          for (const om of ['major', 'minor'] as const)
            for (const os of [0, 2, -3, 0.3, -1.7]) {
              const mine = key(mt, mm);
              const other = key(ot, om);
              const s = keySyncShift(mine, other, os)!;
              expect(Math.abs(s)).toBeLessThanOrEqual(6 + 1e-9);
              const heardOther = transposeKey(other, os);
              expect(isCompatible(transposeKey(mine, s), heardOther)).toBe(true);
              // fractional part follows the other deck (same tuning grid)
              expect(Math.abs(((s - os) % 1 + 1) % 1 - 0) < 1e-9 || Math.abs((((s - os) % 1) + 1) % 1 - 1) < 1e-9).toBe(true);
              // nothing smaller on that grid works
              for (let m = -12; m <= 12; m++) {
                const c = os + (other.tonic - mine.tonic) + m;
                if (Math.abs(c) < Math.abs(s) - 1e-9 && Math.abs(c) <= 6) expect(isCompatible(transposeKey(mine, c), heardOther)).toBe(false);
              }
            }
  });
  it('keeps the other deck’s fine tuning: other at +2.30 st', () => {
    const s = keySyncShift(key(0, 'major'), key(0, 'major'), 2.3)!;
    expect(s).toBeCloseTo(2.3, 9);
  });
  it('prefers the identical key on a tie', () => {
    // Other deck: C major heard at +2.5 st (rounds to E♭, 5B). For me (C major) +2.5 → E♭ (same key)
    // and −2.5 → B♭ (6B, compatible) are equally far; the identical key wins.
    expect(keySyncShift(key(0, 'major'), key(0, 'major'), 2.5)).toBe(2.5);
  });
});

describe('effectiveSemis', () => {
  it('key lock on ignores tempo; off follows it', () => {
    expect(effectiveSemis(2, true, 1.5)).toBe(2);
    expect(effectiveSemis(2, false, 1.5)).toBeCloseTo(2 + 12 * Math.log2(1.5), 12);
    expect(effectiveSemis(0, false, 2)).toBeCloseTo(12, 12);
  });
});

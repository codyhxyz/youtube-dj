import { describe, expect, it } from 'vitest';
import { camelotColor, camelotCompat, camelotOf, keyFromCamelot, keyName, parseCamelot, transposeKey } from '../../src/renderer/state/music';

describe('camelotOf', () => {
  it('maps the anchor keys', () => {
    expect(camelotOf(0, 'major')).toBe('8B'); // C
    expect(camelotOf(9, 'minor')).toBe('8A'); // Am
    expect(camelotOf(7, 'major')).toBe('9B'); // G
    expect(camelotOf(4, 'minor')).toBe('9A'); // Em
    expect(camelotOf(11, 'major')).toBe('1B'); // B
    expect(camelotOf(8, 'minor')).toBe('1A'); // G#m
    expect(camelotOf(5, 'major')).toBe('7B'); // F
    expect(camelotOf(6, 'minor')).toBe('11A'); // F#m
  });
  it('round-trips through keyFromCamelot for all 24 keys', () => {
    for (let t = 0; t < 12; t++)
      for (const mode of ['major', 'minor'] as const) expect(keyFromCamelot(camelotOf(t, mode))).toEqual({ tonic: t, mode });
  });
});

describe('keyName', () => {
  it('uses DJ spelling', () => {
    expect(keyName({ tonic: 6, mode: 'minor' })).toBe('F♯m');
    expect(keyName({ tonic: 3, mode: 'major' })).toBe('E♭');
    expect(keyName({ tonic: -1, mode: 'major' })).toBe('B');
  });
});

describe('camelotCompat', () => {
  it('same, adjacent, relative, and wrap-around', () => {
    expect(camelotCompat('8A', '8A')).toBe('same');
    expect(camelotCompat('8A', '8B')).toBe('compatible');
    expect(camelotCompat('8A', '9A')).toBe('compatible');
    expect(camelotCompat('8A', '7A')).toBe('compatible');
    expect(camelotCompat('12B', '1B')).toBe('compatible');
    expect(camelotCompat('8A', '9B')).toBeNull();
    expect(camelotCompat('8A', '10A')).toBeNull();
    expect(camelotCompat(null, '8A')).toBeNull();
  });
  it('parses case-insensitively and rejects junk', () => {
    expect(parseCamelot('11a')).toEqual({ num: 11, letter: 'A' });
    expect(parseCamelot('13A')).toBeNull();
    expect(parseCamelot('0B')).toBeNull();
  });
});

describe('transposeKey', () => {
  const am = { tonic: 9, mode: 'minor' as const, camelot: '8A', confidence: 0.8 };
  it('rounds fractional shifts to the nearest semitone', () => {
    expect(transposeKey(am, 2.35)).toMatchObject({ tonic: 11, camelot: '10A' });
    expect(transposeKey(am, 0.49).camelot).toBe('8A');
    expect(transposeKey(am, -0.51).camelot).toBe('1A');
    expect(transposeKey(am, 12).camelot).toBe('8A');
    expect(transposeKey(am, 7).camelot).toBe('9A');
  });
});

describe('camelotColor', () => {
  it('gives distinct hues per number and darker minors', () => {
    expect(camelotColor('8A')).not.toBe(camelotColor('8B'));
    expect(camelotColor('1A')).not.toBe(camelotColor('2A'));
    expect(camelotColor('nope')).toContain('228');
    expect(camelotColor('8B', 0.5)).toMatch(/, 0\.5\)$/);
  });
});

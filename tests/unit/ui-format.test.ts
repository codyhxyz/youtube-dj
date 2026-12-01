import { describe, expect, it } from 'vitest';
import { formatBalance, formatBpm, formatDb, formatDuration, formatFilter, formatPct, formatRemaining, formatSemis, formatTime, recordingFileName } from '../../src/renderer/ui/format';

describe('readouts', () => {
  it('formats pitch with sign and typographic minus', () => {
    expect(formatSemis(2.35)).toBe('+2.35');
    expect(formatSemis(-0.1)).toBe('−0.10');
    expect(formatSemis(0)).toBe('±0.00');
    expect(formatSemis(-0.001)).toBe('±0.00');
    expect(formatSemis(12)).toBe('+12.00');
  });
  it('formats tempo and bpm', () => {
    expect(formatPct(3.2)).toBe('+3.20%');
    expect(formatPct(-8)).toBe('−8.00%');
    expect(formatBpm(124)).toBe('124.00');
    expect(formatBpm(null)).toBe('—');
  });
  it('formats time', () => {
    expect(formatTime(187.46, true)).toBe('3:07.4');
    expect(formatTime(59.99)).toBe('0:59');
    expect(formatTime(-3)).toBe('0:00');
    expect(formatTime(5.05, true)).toBe('0:05.0');
    expect(formatRemaining(60, 245, false)).toBe('−3:05');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(245)).toBe('4:05');
    expect(formatDuration(null)).toBe('—');
  });
  it('formats mixer values', () => {
    expect(formatDb(-Infinity)).toBe('−∞ dB');
    expect(formatDb(3)).toBe('+3.0 dB');
    expect(formatDb(-0.04)).toBe('0.0 dB');
    expect(formatDb(-12)).toBe('−12.0 dB');
    expect(formatFilter(-0.4)).toBe('LPF 40%');
    expect(formatFilter(0)).toBe('Off');
    expect(formatFilter(0.25)).toBe('HPF 25%');
    expect(formatBalance(0)).toBe('Center');
    expect(formatBalance(-1)).toBe('A 100%');
  });
  it('makes Finder-friendly recording names', () => {
    expect(recordingFileName(new Date(2026, 11, 1, 21, 4, 3))).toBe('2026-12-01 21.04.03.webm');
  });
});

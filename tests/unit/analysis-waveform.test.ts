import { describe, expect, it } from 'vitest';
import { analyzeChannels } from '../../src/renderer/analysis/analyze';
import { mixToMono } from '../../src/renderer/analysis/dsp';
import { computeWaveform, WAVEFORM_BINS_PER_SECOND } from '../../src/renderer/analysis/waveform';

const SR = 48000;

function tone(hz: number, seconds: number, amp: number): Float32Array {
  const x = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return x;
}

const avg = (a: Uint8Array, from: number, to: number) => a.slice(from, to).reduce((s, v) => s + v, 0) / (to - from);

describe('waveform', () => {
  it('has 150 bins per second and absolute peak levels', () => {
    const x = tone(440, 2, 0.5);
    const w = computeWaveform([x, x], x, SR);
    expect(w.binsPerSecond).toBe(WAVEFORM_BINS_PER_SECOND);
    expect(w.length).toBe(300);
    expect(w.peak.length).toBe(300);
    expect(Math.abs(avg(w.peak, 10, 290) - 0.5 * 255)).toBeLessThan(2);
  });

  it('peak takes the louder channel', () => {
    const l = tone(440, 1, 0.2);
    const r = tone(440, 1, 0.9);
    const w = computeWaveform([l, r], mixToMono([l, r]), SR);
    expect(Math.abs(avg(w.peak, 10, 140) - 0.9 * 255)).toBeLessThan(3);
  });

  it('separates low / mid / high bands, each normalised to 255', () => {
    // 1 s each of 60 Hz, 1 kHz and 8 kHz, at equal amplitude.
    const parts = [tone(60, 1, 0.5), tone(1000, 1, 0.5), tone(8000, 1, 0.5)];
    const x = new Float32Array(SR * 3);
    parts.forEach((p, i) => x.set(p, i * SR));
    const w = computeWaveform([x, x], x, SR);
    const seg = (i: number) => [i * 150 + 20, i * 150 + 130] as const;
    for (const band of [w.low, w.mid, w.high]) expect(Math.max(...band)).toBe(255);
    // low segment: low dominates
    expect(avg(w.low, ...seg(0))).toBeGreaterThan(200);
    expect(avg(w.mid, ...seg(0))).toBeLessThan(80);
    expect(avg(w.high, ...seg(0))).toBeLessThan(10);
    // mid segment
    expect(avg(w.mid, ...seg(1))).toBeGreaterThan(200);
    expect(avg(w.low, ...seg(1))).toBeLessThan(80);
    expect(avg(w.high, ...seg(1))).toBeLessThan(80);
    // high segment
    expect(avg(w.high, ...seg(2))).toBeGreaterThan(200);
    expect(avg(w.low, ...seg(2))).toBeLessThan(10);
  });

  it('waveformOnly skips bpm/key', () => {
    const x = tone(440, 1, 0.5);
    const r = analyzeChannels([x, x], SR, { waveformOnly: true });
    expect(r.analysis).toBeNull();
    expect(r.waveform.length).toBe(150);
  });
});

import { describe, expect, it } from 'vitest';
import { compressorMakeupGain, crossfaderGains, cueMixGains, dbToGain, faderGain, filterCutoffs, gainToDb } from '../../src/renderer/audio/curves';

describe('mixer curves', () => {
  it('dB conversions, with −∞ as a kill', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-Infinity)).toBe(0);
    expect(dbToGain(6)).toBeCloseTo(1.9953, 4);
    expect(gainToDb(0)).toBe(-Infinity);
  });
  it('fader taper', () => {
    expect(faderGain(1)).toBe(1);
    expect(faderGain(0)).toBe(0);
    expect(gainToDb(faderGain(0.5))).toBeCloseTo(-12.04, 2);
  });
  it('smooth crossfader is constant power with −3 dB in the middle', () => {
    expect(crossfaderGains(-1, 'smooth')).toEqual({ a: 1, b: 0 });
    const mid = crossfaderGains(0, 'smooth');
    expect(gainToDb(mid.a)).toBeCloseTo(-3.01, 2);
    expect(gainToDb(mid.b)).toBeCloseTo(-3.01, 2);
    for (let x = -1; x <= 1; x += 0.05) {
      const g = crossfaderGains(x, 'smooth');
      expect(g.a * g.a + g.b * g.b).toBeCloseTo(1, 12);
    }
    const end = crossfaderGains(1, 'smooth');
    expect(end.a).toBeCloseTo(0, 12);
    expect(end.b).toBe(1);
  });
  it('cut crossfader: both full across the travel, fades only at the ends', () => {
    expect(crossfaderGains(0, 'cut')).toEqual({ a: 1, b: 1 });
    expect(crossfaderGains(-1, 'cut')).toEqual({ a: 1, b: 0 });
    expect(crossfaderGains(0.85, 'cut').a).toBe(1);
    expect(crossfaderGains(1, 'cut').a).toBe(0);
    expect(crossfaderGains(-0.9, 'cut').b).toBeCloseTo(1, 9); // 5 % of travel in (t = (x+1)/2)
    expect(crossfaderGains(-0.95, 'cut').b).toBeCloseTo(Math.SQRT1_2, 9); // halfway through the fade zone
    // monotonic
    let prev = 2;
    for (let x = -1; x <= 1.0001; x += 0.01) {
      const a = crossfaderGains(x, 'cut').a;
      expect(a).toBeLessThanOrEqual(prev + 1e-12);
      prev = a;
    }
  });
  it('filter: bypass at center, exponential sweeps out', () => {
    expect(filterCutoffs(0, 24000)).toEqual({ lowpassHz: 24000, highpassHz: 0 });
    expect(filterCutoffs(0.015, 24000)).toEqual({ lowpassHz: 24000, highpassHz: 0 }); // dead zone
    expect(filterCutoffs(-1, 24000).lowpassHz).toBeCloseTo(60, 6);
    expect(filterCutoffs(1, 24000).highpassHz).toBeCloseTo(9000, 6);
    // equal ratio per equal travel (exponential)
    const f = (x: number) => filterCutoffs(x, 24000).lowpassHz;
    expect(f(-0.4) / f(-0.5)).toBeCloseTo(f(-0.7) / f(-0.8), 9);
    expect(filterCutoffs(-0.5, 24000).highpassHz).toBe(0);
    expect(filterCutoffs(0.5, 24000).lowpassHz).toBe(24000);
  });
  it('cue mix is constant power', () => {
    expect(cueMixGains(0)).toEqual({ cue: 1, master: 0 });
    const m = cueMixGains(0.5);
    expect(m.cue * m.cue + m.master * m.master).toBeCloseTo(1, 12);
  });
  it('limiter make-up gain matches the Web Audio formula', () => {
    // threshold −1 dB, ratio 20: 0 dBFS → −0.95 dB; make-up = (1/10^(−0.95/20))^0.6 ≈ +0.57 dB
    expect(gainToDb(compressorMakeupGain(-1, 20))).toBeCloseTo(0.57, 2);
  });
});

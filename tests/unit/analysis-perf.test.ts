import { describe, expect, it } from 'vitest';
import { analyzeChannels } from '../../src/renderer/analysis/analyze';
import { beatTrack } from './analysis-synth';

describe('analysis performance', () => {
  it('a 5-minute stereo 48 kHz track analyses in under 3 s', () => {
    const SR = 48000;
    const ch = beatTrack({ bpm: 126, firstBeat: 0.2, seconds: 300, sr: SR, kind: 'kick', offbeatHats: true, pad: true });
    // a little noise so the filters and FFTs see non-trivial input everywhere
    for (const c of ch) for (let i = 0; i < c.length; i += 1) c[i] += 0.01 * Math.sin(i * 0.7919);
    let waveformAt = 0;
    const t0 = performance.now();
    const r = analyzeChannels(ch, SR, {}, () => (waveformAt = performance.now() - t0));
    const ms = performance.now() - t0;
    console.log(`  5 min stereo 48 kHz: waveform after ${waveformAt.toFixed(0)} ms, full analysis ${ms.toFixed(0)} ms → ${r.analysis!.bpm} BPM, key ${r.analysis!.key?.camelot}`);
    expect(ms).toBeLessThan(3000);
    expect(Math.abs(r.analysis!.bpm! - 126)).toBeLessThanOrEqual(0.05);
    expect(r.waveform.length).toBe(300 * 150);
  });
});

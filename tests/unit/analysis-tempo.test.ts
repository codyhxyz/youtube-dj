import { describe, expect, it } from 'vitest';
import { analyzeChannels } from '../../src/renderer/analysis/analyze';
import { beatTrack } from './analysis-synth';

const SR = 48000;

describe('BPM and beatgrid on synthetic tracks', () => {
  const cases: { bpm: number; firstBeat: number; kind: 'kick' | 'click'; seconds: number; extras?: boolean }[] = [
    { bpm: 90, firstBeat: 0.137, kind: 'kick', seconds: 40 },
    { bpm: 120, firstBeat: 0.25, kind: 'click', seconds: 30 },
    { bpm: 128, firstBeat: 0.05, kind: 'kick', seconds: 40, extras: true },
    { bpm: 140, firstBeat: 0.3, kind: 'click', seconds: 30 },
    { bpm: 174, firstBeat: 0.2, kind: 'kick', seconds: 40 },
    { bpm: 122.7, firstBeat: 0.41, kind: 'kick', seconds: 60, extras: true },
    { bpm: 100.25, firstBeat: 0.0, kind: 'click', seconds: 30 },
  ];
  for (const c of cases) {
    it(`${c.bpm} BPM ${c.kind}s${c.extras ? ' + off-beat hats + pad' : ''}, first beat ${c.firstBeat}s`, () => {
      const ch = beatTrack({ bpm: c.bpm, firstBeat: c.firstBeat, seconds: c.seconds, sr: SR, kind: c.kind, offbeatHats: c.extras, pad: c.extras });
      const { analysis } = analyzeChannels(ch, SR);
      const bpm = analysis!.bpm!;
      const first = analysis!.firstBeatSec!;
      console.log(`  ${c.bpm} BPM ${c.kind}: detected ${bpm} BPM (err ${(bpm - c.bpm).toFixed(4)}), first beat ${first}s (err ${((first - c.firstBeat) * 1000).toFixed(2)} ms)`);
      expect(Math.abs(bpm - c.bpm)).toBeLessThanOrEqual(0.05);
      expect(Math.abs(first - c.firstBeat)).toBeLessThanOrEqual(0.01);
    });
  }

  it('leading silence: first beat is the first actual hit', () => {
    const ch = beatTrack({ bpm: 126, firstBeat: 3.217, seconds: 40, sr: SR, kind: 'kick' });
    const { analysis } = analyzeChannels(ch, SR);
    console.log(`  126 BPM after 3.2 s silence: ${analysis!.bpm} BPM, first beat ${analysis!.firstBeatSec}s`);
    expect(Math.abs(analysis!.bpm! - 126)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(analysis!.firstBeatSec! - 3.217)).toBeLessThanOrEqual(0.01);
  });

  it('44.1 kHz input works the same', () => {
    const ch = beatTrack({ bpm: 128, firstBeat: 0.1, seconds: 30, sr: 44100, kind: 'kick' });
    const { analysis } = analyzeChannels(ch, 44100);
    expect(Math.abs(analysis!.bpm! - 128)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(analysis!.firstBeatSec! - 0.1)).toBeLessThanOrEqual(0.01);
  });

  it('silence has no BPM or grid', () => {
    const ch = [new Float32Array(SR * 10), new Float32Array(SR * 10)];
    const { analysis } = analyzeChannels(ch, SR);
    expect(analysis!.bpm).toBeNull();
    expect(analysis!.firstBeatSec).toBeNull();
    expect(analysis!.key).toBeNull();
  });
});

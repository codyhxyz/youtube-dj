import { describe, expect, it } from 'vitest';
import { analyzeChannels } from '../../src/renderer/analysis/analyze';
import { decimate, mixToMono } from '../../src/renderer/analysis/dsp';
import { detectKey } from '../../src/renderer/analysis/key';
import { keyName } from '../../src/renderer/audio/keys';
import { beatTrack, progression, transpose, triad } from './analysis-synth';

const SR = 48000;
const C4 = 60;
const A3 = 57;

/** I–IV–V–I in C major and i–iv–v–i in A natural minor (roots C4 / A3), with harmonics and bass. */
const C_MAJOR = [triad(C4, false), triad(C4 + 5, false), triad(C4 + 7, false), triad(C4, false)];
const A_MINOR = [triad(A3, true), triad(A3 + 5, true), triad(A3 + 7, true), triad(A3, true)];
/** i–iv–V–i with the harmonic-minor dominant (E major in A minor). */
const A_HARMONIC_MINOR = [triad(A3, true), triad(A3 + 5, true), triad(A3 + 7, false), triad(A3, true)];

function analyse(ch: Float32Array[]) {
  const { analysis } = analyzeChannels(ch, SR);
  const k = analysis!.key!;
  console.log(`  → ${keyName(k.tonic, k.mode)} (${k.camelot}), confidence ${k.confidence.toFixed(3)}`);
  return k;
}

describe('key detection on synthetic progressions', () => {
  const cases: { name: string; chords: number[][]; tonic: number; mode: 'major' | 'minor'; camelot: string }[] = [
    { name: 'C major I–IV–V–I', chords: C_MAJOR, tonic: 0, mode: 'major', camelot: '8B' },
    { name: 'A minor i–iv–v–i', chords: A_MINOR, tonic: 9, mode: 'minor', camelot: '8A' },
    { name: 'A minor i–iv–V–i (harmonic)', chords: A_HARMONIC_MINOR, tonic: 9, mode: 'minor', camelot: '8A' },
    { name: 'F# major (C major +6)', chords: transpose(C_MAJOR, 6), tonic: 6, mode: 'major', camelot: '2B' },
    { name: 'Eb major (C major +3)', chords: transpose(C_MAJOR, 3), tonic: 3, mode: 'major', camelot: '5B' },
    { name: 'G minor (A minor −2)', chords: transpose(A_MINOR, -2), tonic: 7, mode: 'minor', camelot: '6A' },
    { name: 'F# minor (A minor −3)', chords: transpose(A_MINOR, -3), tonic: 6, mode: 'minor', camelot: '11A' },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const k = analyse(progression(c.chords, 2, 3, SR));
      expect({ tonic: k.tonic, mode: k.mode, camelot: k.camelot }).toEqual({ tonic: c.tonic, mode: c.mode, camelot: c.camelot });
      expect(k.confidence).toBeGreaterThan(0);
      expect(k.confidence).toBeLessThanOrEqual(1);
    });
  }

  it('detuned by +30 cents: still C major, tuning estimated', () => {
    const detuned = C_MAJOR.map((ch) => ch.map((m) => m + 0.3));
    const ch = progression(detuned, 2, 3, SR);
    const d = decimate(decimate(mixToMono(ch), SR, 4).data, SR / 4, 2);
    const r = detectKey(d.data, d.sampleRate)!;
    console.log(`  tuning estimate ${r.tuning.toFixed(3)} st`);
    expect(r.key.camelot).toBe('8B');
    expect(Math.abs(r.tuning - 0.3)).toBeLessThan(0.05);
  });

  it('C major chords under a kick drum: still C major', () => {
    const prog = progression(C_MAJOR, 2, 4, SR);
    const drums = beatTrack({ bpm: 124, firstBeat: 0.1, seconds: prog[0].length / SR, sr: SR, kind: 'kick' });
    const mix = prog.map((p, c) => p.map((v, i) => v + drums[c][i]));
    const k = analyse(mix);
    expect(k.camelot).toBe('8B');
  });
});

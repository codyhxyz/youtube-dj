// Synthetic test signals for the analysis tests (not a test file itself).

export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A kick: pitch sweep 150 → 50 Hz with an exponential decay, plus a 2 ms noise click on top. */
function addKick(x: Float32Array, start: number, sr: number, amp: number, rand: () => number): void {
  const n = Math.min(x.length - start, Math.round(0.25 * sr));
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const f = 50 + 100 * Math.exp(-i / (0.03 * sr));
    ph += (2 * Math.PI * f) / sr;
    let v = Math.sin(ph) * Math.exp(-i / (0.09 * sr));
    if (i < 0.002 * sr) v += 0.5 * (rand() * 2 - 1) * (1 - i / (0.002 * sr));
    x[start + i] += amp * v;
  }
}

/** Short broadband click: 1 ms of decaying noise. */
function addClick(x: Float32Array, start: number, sr: number, amp: number, rand: () => number): void {
  const n = Math.min(x.length - start, Math.round(0.004 * sr));
  for (let i = 0; i < n; i++) x[start + i] += amp * (rand() * 2 - 1) * Math.exp(-i / (0.001 * sr));
}

export interface BeatTrackOpts {
  bpm: number;
  firstBeat: number;
  seconds: number;
  sr: number;
  kind: 'kick' | 'click';
  /** Add a quieter off-beat hi-hat (noise burst) between beats. */
  offbeatHats?: boolean;
  /** Add a sustained pad (C major triad) under the beat. */
  pad?: boolean;
  seed?: number;
}

/** Stereo beat track: one hit exactly at firstBeat + n·60/bpm (sample-accurate rounding). */
export function beatTrack(o: BeatTrackOpts): Float32Array[] {
  const len = Math.round(o.seconds * o.sr);
  const x = new Float32Array(len);
  const rand = rng(o.seed ?? 7);
  const period = 60 / o.bpm;
  for (let t = o.firstBeat; t < o.seconds; t += period) {
    const s = Math.round(t * o.sr);
    if (o.kind === 'kick') addKick(x, s, o.sr, 0.6, rand);
    else addClick(x, s, o.sr, 0.8, rand);
    if (o.offbeatHats) {
      const h = Math.round((t + period / 2) * o.sr);
      if (h < len) for (let i = 0; i < 0.03 * o.sr && h + i < len; i++) x[h + i] += 0.15 * (rand() * 2 - 1) * Math.exp(-i / (0.008 * o.sr));
    }
  }
  if (o.pad) {
    for (const hz of [261.63, 329.63, 392.0]) for (let i = 0; i < len; i++) x[i] += 0.05 * Math.sin((2 * Math.PI * hz * i) / o.sr);
  }
  return [x, x.slice()];
}

const A4 = 440;
export const midiHz = (m: number) => A4 * Math.pow(2, (m - 69) / 12);

/**
 * Sustained chord progression with harmonics (amplitudes 1/h for h = 1..6) and a bass note an
 * octave below the root; each chord lasts `chordSec` with short fades. `chords` are lists of MIDI
 * notes, first = root.
 */
export function progression(chords: number[][], chordSec: number, repeats: number, sr: number): Float32Array[] {
  const per = Math.round(chordSec * sr);
  const total = per * chords.length * repeats;
  const x = new Float32Array(total);
  const fade = Math.round(0.02 * sr);
  let idx = 0;
  for (let r = 0; r < repeats; r++) {
    for (const chord of chords) {
      const start = idx * per;
      const notes = [chord[0] - 12, ...chord];
      for (const m of notes) {
        const f0 = midiHz(m);
        for (let h = 1; h <= 6; h++) {
          const f = f0 * h;
          if (f > sr / 2.2) break;
          const amp = 0.08 / h;
          const w = (2 * Math.PI * f) / sr;
          for (let i = 0; i < per; i++) {
            const env = Math.min(1, i / fade, (per - i) / fade);
            x[start + i] += amp * env * Math.sin(w * (start + i));
          }
        }
      }
      idx++;
    }
  }
  return [x, x.slice()];
}

/** Triad as MIDI notes from a root (major or minor), in the octave starting at `octaveRoot`. */
export function triad(root: number, minor: boolean): number[] {
  return [root, root + (minor ? 3 : 4), root + 7];
}

/** Transpose every note of a progression. */
export function transpose(chords: number[][], semis: number): number[][] {
  return chords.map((c) => c.map((m) => m + semis));
}

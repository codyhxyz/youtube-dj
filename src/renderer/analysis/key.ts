// Key detection: tuned chromagram from spectral peaks → Krumhansl-Kessler profile correlation.
import type { Mode, MusicalKey } from '@shared/types';
import { makeKey } from '../audio/keys';
import { FFT, hann } from './dsp';

/** Krumhansl-Kessler probe-tone profiles, tonic first. */
export const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
export const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const FFT_SIZE = 4096;
const MIN_HZ = 50;
const MAX_HZ = 2100;

export interface Chroma {
  /** Pitch-class profile, C..B, summing to 1. */
  chroma: Float64Array;
  /** Estimated tuning offset in semitones (−0.5..0.5) relative to A = 440 Hz. */
  tuning: number;
}

/**
 * Chromagram for a mono signal at ~6 kHz. Each frame (4096-point Hann FFT, ~0.68 s at 6 kHz, 50 %
 * overlap) contributes only its spectral peaks between 50 Hz and 2.1 kHz, at their interpolated
 * frequency, so leakage between neighbouring semitones is minimal. The track's tuning is estimated
 * from those peaks first (magnitude-weighted circular mean of their offset from equal temperament),
 * then each peak goes to its tuned pitch class weighted by cos²(π·offset) · √magnitude. Frames are
 * normalised individually (so loud passages don't dominate) and silent frames are skipped.
 */
export function chromagram(x: Float32Array, sr: number): Chroma {
  const n = FFT_SIZE;
  const hop = n / 2;
  const fft = new FFT(n);
  const win = hann(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const mag = new Float64Array(n / 2);
  const kMin = Math.max(2, Math.floor((MIN_HZ * n) / sr));
  const kMax = Math.min(n / 2 - 2, Math.ceil((MAX_HZ * n) / sr));

  const frames: { pitch: Float64Array; weight: Float64Array }[] = [];
  const energies: number[] = [];
  for (let start = 0; start + n <= x.length; start += hop) {
    let e = 0;
    for (let i = 0; i < n; i++) {
      const v = x[start + i];
      e += v * v;
      re[i] = v * win[i];
      im[i] = 0;
    }
    energies.push(e);
    fft.transform(re, im);
    for (let k = kMin - 1; k <= kMax + 1; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    let maxMag = 0;
    for (let k = kMin; k <= kMax; k++) if (mag[k] > maxMag) maxMag = mag[k];
    const pitches: number[] = [];
    const weights: number[] = [];
    if (maxMag > 0) {
      const floor = maxMag * 0.01; // ignore peaks 40 dB below the frame's strongest
      for (let k = kMin; k <= kMax; k++) {
        const m = mag[k];
        if (m < floor || m <= mag[k - 1] || m < mag[k + 1]) continue;
        const a = Math.log(mag[k - 1] + 1e-12);
        const b = Math.log(m + 1e-12);
        const c = Math.log(mag[k + 1] + 1e-12);
        const den = a - 2 * b + c;
        const delta = den < 0 ? (0.5 * (a - c)) / den : 0;
        const hz = ((k + delta) * sr) / n;
        pitches.push(69 + 12 * Math.log2(hz / 440));
        weights.push(Math.sqrt(m));
      }
    }
    frames.push({ pitch: Float64Array.from(pitches), weight: Float64Array.from(weights) });
  }
  if (frames.length === 0) throw new Error('Track too short for key detection');

  // Skip frames more than 30 dB below the median frame energy (silence, fades).
  const sortedE = [...energies].sort((a, b) => a - b);
  const minE = sortedE[Math.floor(sortedE.length / 2)] * 1e-3;

  let sx = 0;
  let sy = 0;
  frames.forEach((f, i) => {
    if (energies[i] <= minE) return;
    for (let j = 0; j < f.pitch.length; j++) {
      const d = f.pitch[j] - Math.round(f.pitch[j]);
      sx += f.weight[j] * Math.cos(2 * Math.PI * d);
      sy += f.weight[j] * Math.sin(2 * Math.PI * d);
    }
  });
  const tuning = sx === 0 && sy === 0 ? 0 : Math.atan2(sy, sx) / (2 * Math.PI);

  const chroma = new Float64Array(12);
  const fc = new Float64Array(12);
  frames.forEach((f, i) => {
    if (energies[i] <= minE) return;
    fc.fill(0);
    let tot = 0;
    for (let j = 0; j < f.pitch.length; j++) {
      const p = f.pitch[j] - tuning;
      const r = Math.round(p);
      const w = f.weight[j] * Math.cos(Math.PI * (p - r)) ** 2;
      fc[((r % 12) + 12) % 12] += w;
      tot += w;
    }
    if (tot > 0) for (let c = 0; c < 12; c++) chroma[c] += fc[c] / tot;
  });
  let sum = 0;
  for (let c = 0; c < 12; c++) sum += chroma[c];
  if (sum > 0) for (let c = 0; c < 12; c++) chroma[c] /= sum;
  return { chroma, tuning };
}

function pearson(x: ArrayLike<number>, y: ArrayLike<number>, rot: number): number {
  let mx = 0;
  let my = 0;
  for (let i = 0; i < 12; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= 12;
  my /= 12;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < 12; i++) {
    const a = x[(i + rot) % 12] - mx;
    const b = y[i] - my;
    sxy += a * b;
    sxx += a * a;
    syy += b * b;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

export interface KeyScore {
  tonic: number;
  mode: Mode;
  r: number;
}

/** Correlation of the chroma with all 24 rotated profiles, best first. */
export function keyScores(chroma: ArrayLike<number>): KeyScore[] {
  const out: KeyScore[] = [];
  for (let t = 0; t < 12; t++) {
    out.push({ tonic: t, mode: 'major', r: pearson(chroma, KK_MAJOR, t) });
    out.push({ tonic: t, mode: 'minor', r: pearson(chroma, KK_MINOR, t) });
  }
  return out.sort((a, b) => b.r - a.r);
}

/**
 * Key from a ~6 kHz mono signal. Confidence is how far the best key's correlation beats the
 * runner-up, relative to the best: (r1 − r2) / r1, clamped to 0..1. Null for silence.
 */
export function detectKey(x: Float32Array, sr: number): { key: MusicalKey; tuning: number; chroma: Float64Array } | null {
  const { chroma, tuning } = chromagram(x, sr);
  let sum = 0;
  for (let c = 0; c < 12; c++) sum += chroma[c];
  if (sum === 0) return null;
  const [best, second] = keyScores(chroma);
  const confidence = best.r > 0 ? Math.min(1, Math.max(0, (best.r - second.r) / best.r)) : 0;
  return { key: makeKey(best.tonic, best.mode, confidence), tuning, chroma };
}

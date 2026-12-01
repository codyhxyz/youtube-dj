// BPM and beatgrid: multi-band onset-strength envelope → autocorrelation comb over 70–180 BPM →
// phase/tempo grid search → weighted least-squares fit of the actual onset times to a straight grid.
import { biquad, cascade, filter } from './dsp';

export const MIN_BPM = 70;
export const MAX_BPM = 180;
/** Onset envelope frame rate target (frames/s); ≈5.3 ms per frame. */
const ODF_RATE = 187.5;

export interface OnsetEnvelope {
  /** Onset strength per frame (≥ 0). */
  odf: Float32Array;
  /** Frames per second. */
  rate: number;
  /**
   * Frame i represents time (i - 1 + 0.5) / rate: frame 0 is a silent frame before the track
   * (so a hit at t = 0 still shows up as an onset), and frames are aligned to onset times.
   */
}

/** Time (s) of a (fractional) onset-envelope frame index. */
export function frameTime(i: number, rate: number): number {
  return (i - 1 + 0.5) / rate;
}

/**
 * Spectral-flux-like onset strength from a 5-band filterbank (input: mono, ~12 kHz).
 * Per band, energy is summed over a window that ENDS at each frame boundary, log-compressed, and
 * the positive frame-to-frame increase is summed across bands. Because every band's window ends at
 * the same instant, an onset produces its flux peak in the frame containing it in every band, so the
 * envelope is time-aligned to ±½ frame regardless of band. The kick band uses a 20 ms window so a
 * 50 Hz fundamental doesn't ripple the envelope.
 */
export function onsetEnvelope(x: Float32Array, sr: number): OnsetEnvelope {
  const hop = Math.max(1, Math.round(sr / ODF_RATE));
  const rate = sr / hop;
  const frames = Math.floor(x.length / hop) + 1; // + the silent frame before the track
  const nyq = sr / 2;
  const bands: { signal: Float32Array; win: number }[] = [];
  const bp = (lo: number, hi: number) => filter(biquad('lowpass', hi, sr), filter(biquad('highpass', lo, sr), x));
  bands.push({ signal: cascade('lowpass', 150, sr, 4, x), win: Math.round(0.02 * sr) });
  bands.push({ signal: bp(150, 400), win: 2 * hop });
  bands.push({ signal: bp(400, 1000), win: 2 * hop });
  bands.push({ signal: bp(1000, Math.min(2500, nyq * 0.9)), win: 2 * hop });
  if (nyq > 3000) bands.push({ signal: cascade('highpass', 2500, sr, 4, x), win: 2 * hop });

  const odf = new Float32Array(frames);
  const cs = new Float64Array(x.length + 1);
  const e = new Float32Array(frames);
  for (const { signal, win } of bands) {
    cs[0] = 0;
    for (let i = 0; i < signal.length; i++) cs[i + 1] = cs[i] + signal[i] * signal[i];
    let mean = 0;
    e[0] = 0;
    for (let f = 1; f < frames; f++) {
      const end = f * hop;
      const start = Math.max(0, end - win);
      e[f] = (cs[end] - cs[start]) / win;
      mean += e[f];
    }
    mean /= Math.max(1, frames - 1);
    if (mean <= 0) continue;
    const k = 100 / mean;
    let prev = 0;
    for (let f = 1; f < frames; f++) {
      const v = Math.log1p(e[f] * k);
      if (v > prev) odf[f] += v - prev;
      prev = v;
    }
  }
  return { odf, rate };
}

function interp(a: Float32Array | Float64Array, x: number): number {
  const i = Math.floor(x);
  if (i < 0 || i + 1 >= a.length) return 0;
  const f = x - i;
  return a[i] * (1 - f) + a[i + 1] * f;
}

/** Remove the local mean (≈0.5 s centered window) and half-wave rectify: keeps the onset peaks. */
function detrend(odf: Float32Array, rate: number): Float32Array {
  const w = Math.max(1, Math.round(0.25 * rate));
  const cs = new Float64Array(odf.length + 1);
  for (let i = 0; i < odf.length; i++) cs[i + 1] = cs[i] + odf[i];
  const out = new Float32Array(odf.length);
  for (let i = 0; i < odf.length; i++) {
    const a = Math.max(0, i - w);
    const b = Math.min(odf.length, i + w + 1);
    const m = (cs[b] - cs[a]) / (b - a);
    out[i] = Math.max(0, odf[i] - m);
  }
  return out;
}

/** Mild preference for tempi around 128 BPM, used only to break near-ties between tempo octaves. */
function tempoPrior(bpm: number): number {
  const z = Math.log2(bpm / 128);
  return Math.exp(-0.5 * z * z);
}

export interface BeatGridEstimate {
  bpm: number;
  /** First detected beat (s). */
  firstBeatSec: number;
  /** Number of onsets the final grid was fitted to. */
  beatsFitted: number;
}

function combScore(o: Float32Array, period: number, phase: number): number {
  let s = 0;
  for (let p = phase; p < o.length - 1; p += period) s += interp(o, p);
  return s;
}

/**
 * Tempo + grid from an onset envelope. Returns null when there is no rhythm to fit: silence, or
 * fewer than 8 beats with an onset on the grid.
 */
export function estimateBeatGrid(env: OnsetEnvelope): BeatGridEstimate | null {
  const { rate } = env;
  const o = detrend(env.odf, rate);
  let energy = 0;
  for (let i = 0; i < o.length; i++) energy += o[i];
  if (!(energy > 0) || o.length < rate * 4) return null;

  // 1. Autocorrelation up to 4 periods of the slowest tempo.
  const maxLag = Math.ceil(4 * (60 / MIN_BPM) * rate) + 2;
  const r = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0, n = o.length - lag; i < n; i++) s += o[i] * o[i + lag];
    r[lag] = s;
  }

  // 2. Comb over the first four multiples of each candidate period, 70–180 BPM in 0.05 steps.
  const step = 0.05;
  const count = Math.round((MAX_BPM - MIN_BPM) / step) + 1;
  const sal = new Float64Array(count);
  let best = 0;
  for (let c = 0; c < count; c++) {
    const bpm = MIN_BPM + c * step;
    const period = (60 / bpm) * rate;
    let s = 0;
    for (let k = 1; k <= 4; k++) s += interp(r, k * period);
    sal[c] = s * tempoPrior(bpm);
    if (sal[c] > sal[best]) best = c;
  }
  let coarse = MIN_BPM + best * step;
  if (best > 0 && best < count - 1) {
    const a = sal[best - 1];
    const b = sal[best];
    const cc = sal[best + 1];
    const d = a - 2 * b + cc;
    if (d < 0) coarse += step * (0.5 * (a - cc)) / d;
  }

  // 3. Joint tempo/phase search near the coarse tempo, scoring the onset strength on the grid.
  let bestScore = -1;
  let bestPeriod = (60 / coarse) * rate;
  let bestPhase = 0;
  for (let bpm = coarse - 0.6; bpm <= coarse + 0.6 + 1e-9; bpm += 0.02) {
    const period = (60 / bpm) * rate;
    for (let ph = 0; ph < period; ph += 0.5) {
      const s = combScore(o, period, ph);
      if (s > bestScore) {
        bestScore = s;
        bestPeriod = period;
        bestPhase = ph;
      }
    }
  }

  // 4. Fit a straight grid to the actual onset peaks near each predicted beat (weighted LSQ), twice,
  //    narrowing the search window and rejecting outliers. With N beats and ~1 ms onset jitter the
  //    period error is ~jitter·√12/N^1.5, i.e. thousandths of a BPM for a full track.
  let a = bestPhase;
  let period = bestPeriod;
  let fitted: { k: number; pos: number; w: number }[] = [];
  for (const frac of [0.12, 0.06]) {
    const w = Math.max(2, Math.min(Math.round(frac * period), Math.round(0.05 * rate)));
    const pts: { k: number; pos: number; w: number }[] = [];
    const kMax = Math.floor((o.length - 2 - a) / period);
    for (let k = Math.ceil((-a - w) / period); k <= kMax; k++) {
      const c = Math.round(a + k * period);
      let j = -1;
      for (let i = Math.max(1, c - w); i <= Math.min(o.length - 2, c + w); i++) if (j < 0 || o[i] > o[j]) j = i;
      if (j < 0 || o[j] <= 0 || o[j] < o[j - 1] || o[j] < o[j + 1]) continue;
      const den = o[j - 1] - 2 * o[j] + o[j + 1];
      const delta = den < 0 ? (0.5 * (o[j - 1] - o[j + 1])) / den : 0;
      pts.push({ k, pos: j + delta, w: o[j] });
    }
    if (pts.length < 8) break;
    const heights = pts.map((p) => p.w).sort((x, y) => x - y);
    const thr = 0.25 * heights[Math.floor(heights.length / 2)];
    let use = pts.filter((p) => p.w >= thr);
    for (let pass = 0; pass < 2 && use.length >= 8; pass++) {
      const fit = weightedLine(use);
      a = fit.a;
      period = fit.b;
      const res = use.map((p) => Math.abs(p.pos - (a + p.k * period)));
      const mad = [...res].sort((x, y) => x - y)[Math.floor(res.length / 2)] * 1.4826;
      const lim = Math.max(3 * mad, 0.5);
      use = use.filter((_, i) => res[i] <= lim);
    }
    if (use.length >= 8) {
      const fit = weightedLine(use);
      a = fit.a;
      period = fit.b;
      fitted = use;
    }
  }

  // Too few beats backed by onsets: there is no grid we can stand behind.
  if (fitted.length < 8) return null;
  const bpm = (60 * rate) / period;
  // First detected beat: the earliest grid beat backed by a real onset.
  const kFirst = Math.min(...fitted.map((p) => p.k));
  return { bpm, firstBeatSec: frameTime(a + kFirst * period, rate), beatsFitted: fitted.length };
}

function weightedLine(pts: { k: number; pos: number; w: number }[]): { a: number; b: number } {
  let sw = 0, sk = 0, sp = 0, skk = 0, skp = 0;
  for (const p of pts) {
    sw += p.w;
    sk += p.w * p.k;
    sp += p.w * p.pos;
    skk += p.w * p.k * p.k;
    skp += p.w * p.k * p.pos;
  }
  const den = sw * skk - sk * sk;
  const b = (sw * skp - sk * sp) / den;
  const a = (sp - b * sk) / sw;
  return { a, b };
}

// Canvas drawing for band-colored waveforms (zoomed lanes and overviews).
import type { WaveformData } from '@shared/types';
import { BAND } from './theme';

export interface Column {
  peak: number;
  low: number;
  mid: number;
  high: number;
}

/** Max over bins [b0, b1) (at least one bin). Returns null outside the data. */
export function columnAt(w: WaveformData, b0: number, b1: number, out: Column): Column | null {
  let a = Math.floor(b0);
  let b = Math.max(a + 1, Math.floor(b1));
  if (b <= 0 || a >= w.length) return null;
  if (a < 0) a = 0;
  if (b > w.length) b = w.length;
  let pk = 0;
  let lo = 0;
  let md = 0;
  let hi = 0;
  for (let i = a; i < b; i++) {
    if (w.peak[i] > pk) pk = w.peak[i];
    if (w.low[i] > lo) lo = w.low[i];
    if (w.mid[i] > md) md = w.mid[i];
    if (w.high[i] > hi) hi = w.high[i];
  }
  out.peak = pk / 255;
  out.low = lo / 255;
  out.mid = md / 255;
  out.high = hi / 255;
  return out;
}

const rgb = (c: readonly number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/**
 * Draws a mirrored, three-layer band waveform. `binAt(x)` maps a CSS-px column to a fractional bin index.
 * Layers: bass (widest) underneath, mids over it, highs as a bright core — so the shape reads like the sound.
 */
export function drawBands(
  ctx: CanvasRenderingContext2D,
  w: WaveformData,
  x0: number,
  x1: number,
  midY: number,
  halfH: number,
  binAt: (x: number) => number,
  step: number,
  alpha = 1,
): void {
  const col: Column = { peak: 0, low: 0, mid: 0, high: 0 };
  const lowP = new Path2D();
  const midP = new Path2D();
  const highP = new Path2D();
  for (let x = x0; x < x1; x += step) {
    const c = columnAt(w, binAt(x), binAt(x + step), col);
    if (!c) continue;
    // Perceptual height (~dB-like): a linear scale flattens quiet intros/breakdowns (−12 dB ≈ 25% → 44%)
    // to a line you can't beatmatch against, while loud sections still reach the top.
    const amp = Math.pow(c.peak, 0.6) * halfH;
    // Band shares *within this column* decide the colour mix; the envelope always follows the real peak.
    // (Scaling height by track-normalised band energy collapsed bass-less intros to a flat line.)
    const m = Math.max(c.low, c.mid, c.high);
    if (m <= 0) continue;
    const hl = amp * (c.low / m);
    const hm = amp * 0.85 * (c.mid / m);
    const hh = amp * 0.6 * (c.high / m);
    lowP.rect(x, midY - hl, step, hl * 2);
    midP.rect(x, midY - hm, step, hm * 2);
    highP.rect(x, midY - hh, step, hh * 2);
  }
  ctx.fillStyle = rgb(BAND.low, 0.95 * alpha);
  ctx.fill(lowP);
  ctx.fillStyle = rgb(BAND.mid, 0.9 * alpha);
  ctx.fill(midP);
  ctx.fillStyle = rgb(BAND.high, 0.9 * alpha);
  ctx.fill(highP);
}

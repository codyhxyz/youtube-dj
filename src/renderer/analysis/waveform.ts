// Waveform overview data: 150 bins/s, peak |amplitude| plus low/mid/high band energy per bin.
import type { WaveformData } from '@shared/types';
import { biquad, filter } from './dsp';

export const WAVEFORM_BINS_PER_SECOND = 150;
/** Band split for the coloured waveform (matches the mixer's isolator crossovers). */
export const BAND_LOW_HZ = 250;
export const BAND_HIGH_HZ = 2500;

/**
 * - peak: max |sample| over all channels in the bin, ×255 (absolute, so quiet tracks look quiet).
 * - low/mid/high: RMS of the mono mix in each band (2nd-order low-pass at 250 Hz, high-pass at
 *   2.5 kHz, mid = the remainder), each normalised so the track's loudest bin in that band is 255.
 */
export function computeWaveform(channels: Float32Array[], mono: Float32Array, sr: number): WaveformData {
  const n = mono.length;
  const length = Math.ceil((n * WAVEFORM_BINS_PER_SECOND) / sr);
  const peak = new Uint8Array(length);
  const lowE = new Float32Array(length);
  const midE = new Float32Array(length);
  const highE = new Float32Array(length);

  const low = filter(biquad('lowpass', BAND_LOW_HZ, sr), mono);
  const high = filter(biquad('highpass', BAND_HIGH_HZ, sr), mono);

  const binLen = sr / WAVEFORM_BINS_PER_SECOND;
  for (let b = 0; b < length; b++) {
    const s = Math.floor(b * binLen);
    const e = Math.min(n, Math.floor((b + 1) * binLen));
    let pk = 0;
    for (const ch of channels) {
      for (let i = s; i < e; i++) {
        const v = ch[i] < 0 ? -ch[i] : ch[i];
        if (v > pk) pk = v;
      }
    }
    peak[b] = Math.min(255, Math.round(pk * 255));
    let sl = 0;
    let sm = 0;
    let sh = 0;
    for (let i = s; i < e; i++) {
      const l = low[i];
      const h = high[i];
      const m = mono[i] - l - h;
      sl += l * l;
      sm += m * m;
      sh += h * h;
    }
    const cnt = Math.max(1, e - s);
    lowE[b] = Math.sqrt(sl / cnt);
    midE[b] = Math.sqrt(sm / cnt);
    highE[b] = Math.sqrt(sh / cnt);
  }

  return { binsPerSecond: WAVEFORM_BINS_PER_SECOND, length, peak, low: normalise(lowE), mid: normalise(midE), high: normalise(highE) };
}

function normalise(x: Float32Array): Uint8Array {
  let max = 0;
  for (let i = 0; i < x.length; i++) if (x[i] > max) max = x[i];
  const out = new Uint8Array(x.length);
  if (max === 0) return out;
  const k = 255 / max;
  for (let i = 0; i < x.length; i++) out[i] = Math.round(x[i] * k);
  return out;
}

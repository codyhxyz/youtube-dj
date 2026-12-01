// Pure control curves for the mixer (unit-tested).
import type { CrossfaderCurve } from '@shared/types';

export function dbToGain(db: number): number {
  return db === -Infinity ? 0 : Math.pow(10, db / 20);
}

export function gainToDb(g: number): number {
  return g <= 0 ? -Infinity : 20 * Math.log10(g);
}

/** Channel fader / master / cue volume taper: v² (≈ audio taper: 1 → 0 dB, 0.5 → −12 dB, 0 → silent). */
export function faderGain(v: number): number {
  const c = Math.min(1, Math.max(0, v));
  return c * c;
}

/** Width of the fade zone at each end of a 'cut' (scratch) crossfader, as a fraction of travel. */
export const CUT_ZONE = 0.05;

/**
 * Crossfader gains for x in -1 (A) .. 1 (B).
 * smooth: constant power, cos/sin — both decks at −3 dB in the middle.
 * cut: both decks at full level across the travel; each fades out (sine-shaped) only in the last 5 %
 * next to the other side.
 */
export function crossfaderGains(x: number, curve: CrossfaderCurve): { a: number; b: number } {
  const t = (Math.min(1, Math.max(-1, x)) + 1) / 2;
  if (curve === 'smooth') return { a: Math.cos((t * Math.PI) / 2), b: Math.sin((t * Math.PI) / 2) };
  const a = Math.min(1, (1 - t) / CUT_ZONE);
  const b = Math.min(1, t / CUT_ZONE);
  return { a: Math.sin((a * Math.PI) / 2), b: Math.sin((b * Math.PI) / 2) };
}

/** Knob dead zone around the filter's center, where it is fully bypassed. */
export const FILTER_DEAD_ZONE = 0.02;
export const LPF_MAX_HZ = 20000;
export const LPF_MIN_HZ = 60;
export const HPF_MIN_HZ = 20;
export const HPF_MAX_HZ = 9000;

/**
 * Bipolar filter knob → biquad cutoffs. Left of center sweeps a low-pass down from 20 kHz to 60 Hz,
 * right sweeps a high-pass up from 20 Hz to 9 kHz, both exponentially (equal musical steps per unit of
 * travel). The idle filter sits at a cutoff where its biquad is an exact identity (LPF at Nyquist,
 * HPF at 0 Hz), so at center the filter is truly bypassed.
 */
export function filterCutoffs(x: number, nyquist: number): { lowpassHz: number; highpassHz: number } {
  const c = Math.min(1, Math.max(-1, x));
  const amt = (Math.abs(c) - FILTER_DEAD_ZONE) / (1 - FILTER_DEAD_ZONE);
  if (amt <= 0) return { lowpassHz: nyquist, highpassHz: 0 };
  if (c < 0) return { lowpassHz: LPF_MAX_HZ * Math.pow(LPF_MIN_HZ / LPF_MAX_HZ, amt), highpassHz: 0 };
  return { lowpassHz: nyquist, highpassHz: HPF_MIN_HZ * Math.pow(HPF_MAX_HZ / HPF_MIN_HZ, amt) };
}

/** Headphone mix: 0 = cue only, 1 = master only, constant power in between. */
export function cueMixGains(mix: number): { cue: number; master: number } {
  const t = Math.min(1, Math.max(0, mix));
  return { cue: Math.cos((t * Math.PI) / 2), master: Math.sin((t * Math.PI) / 2) };
}

/**
 * Chromium's DynamicsCompressorNode applies an automatic make-up gain of (1 / fullRangeGain)^0.6,
 * where fullRangeGain is the static curve's gain for a 0 dBFS input (Web Audio spec, "makeup gain").
 * For a hard-knee limiter that is threshold + (0 − threshold)/ratio dB. We undo it after the
 * limiter so material below the threshold passes at exactly unity gain.
 */
export function compressorMakeupGain(thresholdDb: number, ratio: number): number {
  const fullRangeDb = thresholdDb + (0 - thresholdDb) / ratio;
  return Math.pow(1 / dbToGain(fullRangeDb), 0.6);
}

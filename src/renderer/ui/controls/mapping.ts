// Pure value mapping for knobs and faders (value <-> normalized 0..1, drag/wheel/key deltas).

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function roundTo(v: number, step: number): number {
  if (step <= 0) return v;
  const r = Math.round(v / step) * step;
  // Kill float noise like 0.30000000000000004.
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)));
  return Number(r.toFixed(decimals));
}

/** A control's scale. toNorm/fromNorm must be inverses on [min, max]. */
export interface Scale {
  min: number;
  max: number;
  toNorm(v: number): number;
  fromNorm(n: number): number;
}

export function linearScale(min: number, max: number): Scale {
  return {
    min,
    max,
    toNorm: (v) => clamp((v - min) / (max - min), 0, 1),
    fromNorm: (n) => min + clamp(n, 0, 1) * (max - min),
  };
}

/**
 * DJ isolator EQ: norm 0 = kill (−∞ dB), 0.5 = 0 dB (12 o'clock), 1 = +maxDb.
 * Below center the gain is (n/0.5)², so n = 0.25 is −12 dB.
 */
export function eqScale(maxDb = 6): Scale {
  return {
    min: -Infinity,
    max: maxDb,
    toNorm(v) {
      if (v === -Infinity) return 0;
      if (v >= 0) return 0.5 + 0.5 * clamp(v / maxDb, 0, 1);
      const g = Math.pow(10, v / 20); // linear gain, (0,1)
      return clamp(0.5 * Math.sqrt(g), 0, 0.5);
    },
    fromNorm(n) {
      const c = clamp(n, 0, 1);
      if (c <= 0.0005) return -Infinity;
      if (c >= 0.5) return ((c - 0.5) / 0.5) * maxDb;
      return 20 * Math.log10(Math.pow(c / 0.5, 2));
    },
  };
}

/** Knob sweep: norm 0..1 → −135°..+135° (0° = 12 o'clock). */
export function knobAngle(norm: number): number {
  return -135 + clamp(norm, 0, 1) * 270;
}

export interface DragOptions {
  /** Pixels of drag for the full 0..1 range. */
  pixelsForRange: number;
  /** Divides sensitivity when fine (shift) is held. */
  fineFactor?: number;
  fine?: boolean;
}

/** New normalized value after a pointer moves `deltaPx` (positive = up/right = increase). */
export function dragNorm(startNorm: number, deltaPx: number, o: DragOptions): number {
  const per = o.pixelsForRange * (o.fine ? (o.fineFactor ?? 10) : 1);
  return clamp(startNorm + deltaPx / per, 0, 1);
}

/** Wheel: one notch (deltaY ±100) moves `notch` of the range, `notch/fineFactor` with shift. Scrolling up increases. */
export function wheelNorm(norm: number, deltaY: number, notch = 0.02, fine = false, fineFactor = 10): number {
  const d = (-deltaY / 100) * notch * (fine ? 1 / fineFactor : 1);
  return clamp(norm + d, 0, 1);
}

/** Step a value by key: arrows step, shift-arrows fine step, clamped. */
export function stepValue(v: number, dir: -1 | 1, step: number, scale: Pick<Scale, 'min' | 'max'>, precision: number): number {
  const base = Number.isFinite(v) ? v : scale.min === -Infinity ? -24 : scale.min;
  const lo = Number.isFinite(scale.min) ? scale.min : -Infinity;
  return roundTo(clamp(base + dir * step, lo, scale.max), precision);
}

/** Pitch math: value in semitones from a relative horizontal drag on the pitch ribbon. */
export function pitchFromDrag(startSemis: number, deltaPx: number, ribbonWidthPx: number, fine: boolean): number {
  // Coarse: the ribbon's width spans the full 24 st. Fine (shift): 1/20th, so 1 px ≈ 0.01 st on a ~400 px ribbon... roughly.
  const perPx = (24 / Math.max(1, ribbonWidthPx)) / (fine ? 20 : 1);
  return roundTo(clamp(startSemis + deltaPx * perPx, -12, 12), 0.01);
}

/** Smoothly step the crossfader while an arrow key is held: units per second → delta for dt. */
export function heldStep(v: number, dir: -1 | 1, dtSec: number, unitsPerSec: number, min: number, max: number): number {
  return clamp(v + dir * unitsPerSec * dtSec, min, max);
}

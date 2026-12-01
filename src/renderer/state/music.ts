// Pure key / Camelot helpers used by the UI (badges, wheel, library compatibility).
import type { MusicalKey, Mode } from '@shared/types';

/** DJ-conventional spelling: sharps for C♯/F♯, flats for E♭/A♭/B♭. */
export const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'] as const;

export function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

export function keyName(key: Pick<MusicalKey, 'tonic' | 'mode'>): string {
  return NOTE_NAMES[mod(key.tonic, 12)] + (key.mode === 'minor' ? 'm' : '');
}

/** Camelot number (1..12) and letter for a tonic/mode. C major = 8B, A minor = 8A. */
export function camelotOf(tonic: number, mode: Mode): string {
  const majorTonic = mode === 'major' ? mod(tonic, 12) : mod(tonic + 3, 12);
  const num = mod(majorTonic * 7 + 7, 12) + 1;
  return `${num}${mode === 'major' ? 'B' : 'A'}`;
}

export interface Camelot {
  num: number;
  letter: 'A' | 'B';
}

export function parseCamelot(code: string): Camelot | null {
  const m = /^(1[0-2]|[1-9])([AB])$/.exec(code.trim().toUpperCase());
  if (!m) return null;
  return { num: Number(m[1]), letter: m[2] as 'A' | 'B' };
}

/** Inverse of camelotOf. */
export function keyFromCamelot(code: string): Pick<MusicalKey, 'tonic' | 'mode'> | null {
  const c = parseCamelot(code);
  if (!c) return null;
  // num = majorTonic*7 + 7 + 1 (mod 12) → majorTonic = (num - 8) * 7 (since 7*7 ≡ 1 mod 12)
  const majorTonic = mod((c.num - 8) * 7, 12);
  return c.letter === 'B' ? { tonic: majorTonic, mode: 'major' } : { tonic: mod(majorTonic - 3, 12), mode: 'minor' };
}

export type Compat = 'same' | 'compatible' | null;

/** Harmonic-mixing compatibility on the Camelot wheel: same code, ±1 same letter, or relative major/minor. */
export function camelotCompat(a: string | null | undefined, b: string | null | undefined): Compat {
  if (!a || !b) return null;
  const x = parseCamelot(a);
  const y = parseCamelot(b);
  if (!x || !y) return null;
  if (x.num === y.num && x.letter === y.letter) return 'same';
  if (x.num === y.num) return 'compatible';
  if (x.letter === y.letter) {
    const d = mod(x.num - y.num, 12);
    if (d === 1 || d === 11) return 'compatible';
  }
  return null;
}

/** Transpose a key by a (possibly fractional) shift; the shift is rounded to the nearest semitone. */
export function transposeKey(key: MusicalKey, semis: number): MusicalKey {
  const tonic = mod(key.tonic + Math.round(semis), 12);
  return { ...key, tonic, camelot: camelotOf(tonic, key.mode) };
}

// Camelot wheel hues, 1..12 (the familiar harmonic-mixing wheel: 1 aqua → 4 yellow → 7 rose → 10 violet → 12 cyan).
const CAMELOT_HUES = [168, 138, 96, 54, 32, 12, 348, 320, 290, 258, 224, 194];

export function camelotHue(code: string): number | null {
  const c = parseCamelot(code);
  return c ? CAMELOT_HUES[c.num - 1] : null;
}

/** Fill color for a Camelot code. Minor (A) is deeper, major (B) lighter, like the printed wheel. */
export function camelotColor(code: string | null | undefined, alpha = 1): string {
  const c = code ? parseCamelot(code) : null;
  if (!c) return `hsla(228, 10%, 46%, ${alpha})`;
  const h = CAMELOT_HUES[c.num - 1];
  return c.letter === 'A' ? `hsla(${h}, 72%, 56%, ${alpha})` : `hsla(${h}, 82%, 70%, ${alpha})`;
}

/** Text color that stays legible on top of camelotColor(code). */
export function camelotInk(code: string | null | undefined): string {
  const c = code ? parseCamelot(code) : null;
  if (!c) return '#e7e9f0';
  return '#14161d';
}

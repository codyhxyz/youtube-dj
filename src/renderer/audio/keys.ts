// Pure key / Camelot math used by the engine (key sync, effective key) and by analysis (camelot codes).
import type { Mode, MusicalKey } from '@shared/types';

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** Camelot code for a tonic/mode. C major = 8B, A minor = 8A. */
export function camelotCode(tonic: number, mode: Mode): string {
  const majorTonic = mode === 'major' ? mod(tonic, 12) : mod(tonic + 3, 12);
  const num = mod(majorTonic * 7 + 7, 12) + 1;
  return `${num}${mode === 'major' ? 'B' : 'A'}`;
}

export function parseCamelot(code: string): { num: number; letter: 'A' | 'B' } {
  const m = /^(1[0-2]|[1-9])([AB])$/.exec(code);
  if (!m) throw new Error(`Not a Camelot code: "${code}"`);
  return { num: Number(m[1]), letter: m[2] as 'A' | 'B' };
}

export function keyName(tonic: number, mode: Mode): string {
  return NOTE_NAMES[mod(Math.round(tonic), 12)] + (mode === 'minor' ? 'm' : '');
}

export function makeKey(tonic: number, mode: Mode, confidence: number): MusicalKey {
  const t = mod(Math.round(tonic), 12);
  return { tonic: t, mode, camelot: camelotCode(t, mode), confidence };
}

/** Transpose a key by a (possibly fractional) shift. Keys live on the semitone grid, so the shift is rounded. */
export function transposeKey(key: MusicalKey, semis: number): MusicalKey {
  return makeKey(key.tonic + Math.round(semis), key.mode, key.confidence);
}

/** Camelot compatibility: same code, ±1 number with the same letter, or the relative major/minor (same number). */
export function camelotRelation(a: string, b: string): 'same' | 'compatible' | null {
  const x = parseCamelot(a);
  const y = parseCamelot(b);
  if (x.num === y.num) return x.letter === y.letter ? 'same' : 'compatible';
  if (x.letter !== y.letter) return null;
  const d = mod(x.num - y.num, 12);
  return d === 1 || d === 11 ? 'compatible' : null;
}

export function isCompatible(a: MusicalKey, b: MusicalKey): boolean {
  return camelotRelation(a.camelot, b.camelot) !== null;
}

/**
 * Key sync. Returns the total shift (semitones, relative to the track's detected key) that makes
 * `mine` sound in the same or a Camelot-compatible key as `other` as it is currently heard
 * (`other.key` shifted by `otherShift`, which may be fractional), with |shift| ≤ maxShift.
 *
 * The result keeps the fractional part of the other deck's shift so both decks end up on the same
 * tuning grid (other at +2.30 st → we land on n + 0.30), not merely on the same rounded key name.
 * Among the candidates the smallest |shift| wins; ties prefer the identical key. Returns null if
 * no candidate exists (can't happen for maxShift ≥ 6, since the same key repeats every 12).
 */
export function keySyncShift(mine: MusicalKey, other: MusicalKey, otherShift: number, maxShift = 6): number | null {
  // Continuous pitch-class distance from my tonic to the other deck's heard tonic.
  const base = other.tonic + otherShift - mine.tonic;
  const otherHeard = transposeKey(other, otherShift);
  let best: { shift: number; same: boolean } | null = null;
  const eps = 1e-9;
  for (let m = -24; m <= 24; m++) {
    const shift = base + m;
    if (Math.abs(shift) > maxShift + eps) continue;
    const heard = transposeKey(mine, shift);
    const rel = camelotRelation(heard.camelot, otherHeard.camelot);
    if (!rel) continue;
    const same = rel === 'same';
    if (
      !best ||
      Math.abs(shift) < Math.abs(best.shift) - eps ||
      (Math.abs(Math.abs(shift) - Math.abs(best.shift)) <= eps && same && !best.same)
    ) {
      best = { shift, same };
    }
  }
  return best ? best.shift : null;
}

/** Effective (heard) pitch shift: pitch knob plus the vinyl shift when key lock is off. */
export function effectiveSemis(pitchSemis: number, keyLock: boolean, rate: number): number {
  return pitchSemis + (keyLock ? 0 : 12 * Math.log2(rate));
}

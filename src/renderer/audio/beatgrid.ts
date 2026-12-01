// Pure beatgrid math: the grid is firstBeatSec + n * 60/bpm (n may be negative). Times are track seconds.

export interface Grid {
  bpm: number;
  firstBeatSec: number;
}

export function beatPeriod(bpm: number): number {
  return 60 / bpm;
}

/** Fractional beat index of `t` on the grid (0 at firstBeatSec). */
export function beatIndex(t: number, g: Grid): number {
  return (t - g.firstBeatSec) / beatPeriod(g.bpm);
}

export function beatTime(n: number, g: Grid): number {
  return g.firstBeatSec + n * beatPeriod(g.bpm);
}

export function nearestBeat(t: number, g: Grid): number {
  return beatTime(Math.round(beatIndex(t, g)), g);
}

/** Snap to the nearest beat when quantize is on and there is a grid; otherwise return t unchanged. */
export function quantize(t: number, g: Grid | null, on: boolean): number {
  return on && g ? nearestBeat(t, g) : t;
}

/** Phase within the current beat, 0..1. */
export function beatPhase(t: number, g: Grid): number {
  const b = beatIndex(t, g);
  return b - Math.floor(b);
}

/** Wrap x into [-0.5, 0.5). */
export function wrapHalf(x: number): number {
  return x - Math.floor(x + 0.5);
}

/**
 * Tempo for SYNC. Returns the playback rate that makes `myBpm * rate` equal the target effective BPM
 * times ½, 1 or 2, choosing whichever is closest to rate 1 (0 % tempo). `multiplier` is my effective
 * BPM divided by the target's.
 */
export function syncRate(myBpm: number, targetEffectiveBpm: number): { rate: number; multiplier: 0.5 | 1 | 2 } {
  let best: { rate: number; multiplier: 0.5 | 1 | 2 } | null = null;
  for (const m of [1, 0.5, 2] as const) {
    const rate = (targetEffectiveBpm * m) / myBpm;
    if (!best || Math.abs(Math.log(rate)) < Math.abs(Math.log(best.rate)) - 1e-12) best = { rate, multiplier: m };
  }
  return best!;
}

/**
 * Phase alignment for SYNC: how many seconds (track time) to move my playhead so my beats land on
 * the other deck's beats. `multiplier` = my effective BPM / other's (½, 1, 2). With ½ (I'm half-time)
 * my beat may land on either of two of their beats; the one needing the smaller move is chosen.
 * The result is within ±half of my beat period.
 */
export function phaseAlignOffset(myPos: number, my: Grid, otherPos: number, other: Grid, multiplier: number): number {
  const myPhase = beatPhase(myPos, my);
  const otherBeat = beatIndex(otherPos, other);
  // My beats per their beat = multiplier. Candidate target phases: frac(multiplier*(otherBeat + j)).
  const candidates = multiplier < 1 ? [0, 1].map((j) => multiplier * (otherBeat + j)) : [multiplier * otherBeat];
  let bestDelta = Infinity;
  for (const c of candidates) {
    const target = c - Math.floor(c);
    const delta = wrapHalf(target - myPhase);
    if (Math.abs(delta) < Math.abs(bestDelta)) bestDelta = delta;
  }
  return bestDelta * beatPeriod(my.bpm);
}

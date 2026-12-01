// Pure loop math. Loops are [start, end) in track seconds; the stretch node wraps input time at loopEnd.
import { beatIndex, beatPeriod, beatTime, nearestBeat, type Grid } from './beatgrid';

export interface Region {
  startSec: number;
  endSec: number;
}

/**
 * Where a playhead that has run linearly to `raw` actually is, given the node's loop behaviour:
 * once input time reaches loopEnd it jumps back by the loop length (repeatedly). Positions before
 * loopEnd are untouched, so a loop set ahead of the playhead is reached by playing into it.
 */
export function foldIntoLoop(raw: number, loopStart: number, loopEnd: number): number {
  const len = loopEnd - loopStart;
  if (!(len > 0) || raw < loopEnd) return raw;
  return loopStart + ((((raw - loopStart) % len) + len) % len);
}

/**
 * Beat loop of `beats` beats around the playhead. With quantize on and a grid, the loop starts on
 * the grid step the playhead is in (step = 1 beat, or the loop length for loops shorter than a beat),
 * so the playhead is inside the loop immediately and the loop sits on the grid. Without, it starts
 * at the playhead.
 */
export function beatLoopRegion(pos: number, grid: Grid, beats: number, quantizeOn: boolean): Region {
  const len = beats * beatPeriod(grid.bpm);
  if (!quantizeOn) return { startSec: pos, endSec: pos + len };
  const step = Math.min(1, beats);
  const startBeat = Math.floor(beatIndex(pos, grid) / step + 1e-9) * step;
  const startSec = beatTime(startBeat, grid);
  return { startSec, endSec: startSec + len };
}

/** Halve (factor ½) or double (factor 2) a loop, keeping its start. */
export function resizeLoop(r: Region, factor: number): Region {
  return { startSec: r.startSec, endSec: r.startSec + (r.endSec - r.startSec) * factor };
}

/** Snap a loop in/out point to the nearest beat when quantize is on. */
export function snapLoopPoint(t: number, grid: Grid | null, quantizeOn: boolean): number {
  return quantizeOn && grid ? nearestBeat(t, grid) : t;
}

export const MIN_LOOP_BEATS = 1 / 32;
export const MAX_LOOP_BEATS = 32;

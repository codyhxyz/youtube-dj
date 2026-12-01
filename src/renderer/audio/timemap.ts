// Main-thread mirror of the Signalsmith worklet's time map (see SignalsmithStretch.mjs `schedule` /
// `process`). The worklet holds a list of segments {output (context time), input (track time), rate,
// active, loop}; at context time t it plays input = seg.input + (t - seg.output) * rate, wrapped at
// loopEnd. Because both sides apply the same piecewise-linear map to the same AudioContext clock,
// evaluating it here gives the exact playhead with no jitter, at any frame rate. The node's own
// `inputTime` messages are the same quantity sampled every update interval; we use them only as a
// cross-check (see Deck.debugDrift).
import { foldIntoLoop } from './loops';

export interface Segment {
  /** AudioContext time at which this segment starts to be heard (node-latency compensated). */
  output: number;
  /** Track time at `output`. */
  input: number;
  rate: number;
  active: boolean;
  semitones: number;
  loopStart: number;
  loopEnd: number;
}

export function inputAt(seg: Segment, t: number): number {
  const raw = seg.input + (seg.active ? (t - seg.output) * seg.rate : 0);
  return foldIntoLoop(raw, seg.loopStart, seg.loopEnd);
}

export class TimeMap {
  private segs: Segment[];

  constructor(initial: Segment) {
    this.segs = [initial];
  }

  /** The segment in force at context time t (the first one is extrapolated backwards, as the worklet does). */
  segmentAt(t: number): Segment {
    let s = this.segs[0];
    for (let i = 1; i < this.segs.length && this.segs[i].output <= t; i++) s = this.segs[i];
    return s;
  }

  positionAt(t: number): number {
    return inputAt(this.segmentAt(t), t);
  }

  last(): Segment {
    return this.segs[this.segs.length - 1];
  }

  /** A segment scheduled for later than `now` that hasn't started yet, if any. */
  pending(now: number): Segment | null {
    const l = this.last();
    return this.segs.length > 1 && l.output > now ? l : null;
  }

  /**
   * Mirror of worklet `schedule()`: it removes every segment whose output time is at or after its
   * current time, then appends the new one. `now` is our best estimate of the worklet's current time.
   */
  push(seg: Segment, now: number): void {
    while (this.segs.length && this.last().output >= now) this.segs.pop();
    this.segs.push(seg);
    // Drop history that can no longer be in force.
    while (this.segs.length > 1 && this.segs[1].output <= now) this.segs.shift();
  }

  segments(): readonly Segment[] {
    return this.segs;
  }
}

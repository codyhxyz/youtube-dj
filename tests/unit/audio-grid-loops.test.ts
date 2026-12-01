import { describe, expect, it } from 'vitest';
import { beatIndex, beatPhase, nearestBeat, phaseAlignOffset, quantize, syncRate, wrapHalf, type Grid } from '../../src/renderer/audio/beatgrid';
import { beatLoopRegion, foldIntoLoop, resizeLoop, snapLoopPoint } from '../../src/renderer/audio/loops';
import { inputAt, TimeMap, type Segment } from '../../src/renderer/audio/timemap';

const g120: Grid = { bpm: 120, firstBeatSec: 0.1 }; // beats at 0.1, 0.6, 1.1, ...

describe('beatgrid', () => {
  it('nearest beat and quantize', () => {
    expect(nearestBeat(0.34, g120)).toBeCloseTo(0.1, 12);
    expect(nearestBeat(0.36, g120)).toBeCloseTo(0.6, 12);
    expect(nearestBeat(-0.3, g120)).toBeCloseTo(-0.4, 12); // grid extends before the first beat
    expect(quantize(0.36, g120, true)).toBeCloseTo(0.6, 12);
    expect(quantize(0.36, g120, false)).toBe(0.36);
    expect(quantize(0.36, null, true)).toBe(0.36);
  });
  it('phase and index', () => {
    expect(beatIndex(1.1, g120)).toBeCloseTo(2, 12);
    expect(beatPhase(0.85, g120)).toBeCloseTo(0.5, 12);
    expect(beatPhase(0.1, g120)).toBeCloseTo(0, 12);
    expect(wrapHalf(0.7)).toBeCloseTo(-0.3, 12);
    expect(wrapHalf(-0.6)).toBeCloseTo(0.4, 12);
  });
  it('sync rate folds ×½ / ×2 to stay closest to 0 %', () => {
    expect(syncRate(120, 126)).toEqual({ rate: 1.05, multiplier: 1 });
    // 70 BPM track to a 140 BPM deck: it plays half time, no tempo change
    expect(syncRate(70, 140)).toEqual({ rate: 1, multiplier: 0.5 });
    // 174 → 87: double time
    expect(syncRate(174, 87)).toEqual({ rate: 1, multiplier: 2 });
    // 128 → 66: half of 132 would be 66 → match 132 at rate 1.03125
    const r = syncRate(128, 66);
    expect(r.multiplier).toBe(2);
    expect(r.rate).toBeCloseTo(132 / 128, 12);
  });
  it('phase align: equal tempo', () => {
    const mine: Grid = { bpm: 120, firstBeatSec: 0 };
    const theirs: Grid = { bpm: 120, firstBeatSec: 0.05 };
    // they are 0.1 s into a beat (phase 0.2); I am at phase 0.5 → move back 0.15 s
    const off = phaseAlignOffset(10.25, mine, 10.15, theirs, 1);
    expect(off).toBeCloseTo(-0.15, 9);
    expect(beatPhase(10.25 + off, mine)).toBeCloseTo(beatPhase(10.15, theirs), 9);
  });
  it('phase align never moves more than half a beat', () => {
    const mine: Grid = { bpm: 128, firstBeatSec: 0.37 };
    const theirs: Grid = { bpm: 128, firstBeatSec: 0.02 };
    for (let p = 0; p < 2; p += 0.0137) {
      const off = phaseAlignOffset(20 + p, mine, 33.3, theirs, 1);
      expect(Math.abs(off)).toBeLessThanOrEqual(60 / 128 / 2 + 1e-9);
      expect(wrapHalf(beatPhase(20 + p + off, mine) - beatPhase(33.3, theirs))).toBeCloseTo(0, 9);
    }
  });
  it('phase align at double / half time', () => {
    const mine: Grid = { bpm: 140, firstBeatSec: 0 };
    const theirs: Grid = { bpm: 70, firstBeatSec: 0 };
    // I'm double time (multiplier 2): my beats every 0.4286 s, theirs every 0.857 s. They're at phase 0.25.
    const theirPos = 0.857142857 * 10.25;
    const off = phaseAlignOffset(5.1, mine, theirPos, theirs, 2);
    expect(beatPhase(5.1 + off, mine)).toBeCloseTo(0.5, 6); // 2 × 0.25
    // Half time: either of their two beats is acceptable; the move stays under half my beat.
    const off2 = phaseAlignOffset(5.1, theirs, 0.4285714 * 7.5, mine, 0.5);
    expect(Math.abs(off2)).toBeLessThanOrEqual(60 / 70 / 2 + 1e-9);
    const ph = beatPhase(5.1 + off2, theirs);
    expect([0.25, 0.75].some((t) => Math.abs(wrapHalf(ph - t)) < 1e-6)).toBe(true);
  });
});

describe('loops', () => {
  it('folds positions like the stretch node', () => {
    expect(foldIntoLoop(4.9, 4, 5)).toBe(4.9);
    expect(foldIntoLoop(5, 4, 5)).toBe(4);
    expect(foldIntoLoop(7.25, 4, 5)).toBeCloseTo(4.25, 12);
    expect(foldIntoLoop(3, 4, 5)).toBe(3); // before the loop: play into it
    expect(foldIntoLoop(9, 4, 4)).toBe(9); // disabled
  });
  it('beat loops start on the grid step the playhead is in', () => {
    // 1 beat at 120 BPM, playhead 0.4 → beat 0.1..0.6
    let r = beatLoopRegion(0.4, g120, 1, true);
    expect(r.startSec).toBeCloseTo(0.1, 12);
    expect(r.endSec).toBeCloseTo(0.6, 12);
    // 1/4 beat (0.125 s), playhead 0.4 → step 0.125 → 0.35..0.475 contains 0.4
    r = beatLoopRegion(0.4, g120, 0.25, true);
    expect(r.startSec).toBeCloseTo(0.35, 12);
    expect(r.endSec).toBeCloseTo(0.475, 12);
    // 4 beats from mid-beat: starts on the current beat
    r = beatLoopRegion(1.3, g120, 4, true);
    expect(r.startSec).toBeCloseTo(1.1, 12);
    expect(r.endSec).toBeCloseTo(3.1, 12);
    // exactly on a beat
    r = beatLoopRegion(1.1, g120, 2, true);
    expect(r.startSec).toBeCloseTo(1.1, 9);
    // quantize off: starts at the playhead
    r = beatLoopRegion(0.4, g120, 1, false);
    expect(r).toEqual({ startSec: 0.4, endSec: 0.9 });
  });
  it('the playhead is always inside a fresh quantized beat loop', () => {
    for (const beats of [1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32]) {
      for (let p = 0.2; p < 5; p += 0.0731) {
        const r = beatLoopRegion(p, g120, beats, true);
        expect(p).toBeGreaterThanOrEqual(r.startSec - 1e-9);
        expect(p).toBeLessThan(r.endSec);
        expect(r.endSec - r.startSec).toBeCloseTo((beats * 60) / 120, 9);
      }
    }
  });
  it('halve / double keep the start', () => {
    expect(resizeLoop({ startSec: 1, endSec: 3 }, 0.5)).toEqual({ startSec: 1, endSec: 2 });
    expect(resizeLoop({ startSec: 1, endSec: 3 }, 2)).toEqual({ startSec: 1, endSec: 5 });
  });
  it('loop in/out snap to the nearest beat with quantize', () => {
    expect(snapLoopPoint(0.34, g120, true)).toBeCloseTo(0.1, 12);
    expect(snapLoopPoint(0.34, g120, false)).toBe(0.34);
  });
});

describe('time map (mirror of the worklet schedule)', () => {
  const seg = (o: Partial<Segment>): Segment => ({ output: 0, input: 0, rate: 1, active: true, semitones: 0, loopStart: 0, loopEnd: 0, ...o });
  it('interpolates input time by context time × rate', () => {
    expect(inputAt(seg({ output: 10, input: 5, rate: 1.5 }), 12)).toBeCloseTo(8, 12);
    expect(inputAt(seg({ output: 10, input: 5, active: false }), 12)).toBe(5);
    expect(inputAt(seg({ output: 10, input: 4.5, loopStart: 4, loopEnd: 5 }), 11.2)).toBeCloseTo(4.7, 12);
  });
  it('switches segments at their output time and drops not-yet-started ones like the worklet', () => {
    const m = new TimeMap(seg({ output: 0, input: 0 }));
    m.push(seg({ output: 1.05, input: 30 }), 1.0); // a seek scheduled ahead
    expect(m.positionAt(1.02)).toBeCloseTo(1.02, 12);
    expect(m.positionAt(1.06)).toBeCloseTo(30.01, 12);
    expect(m.pending(1.0)?.input).toBe(30);
    // a new change at 1.01 drops the pending seek (output 1.05 ≥ now) — the deck carries the seek
    // into the new segment itself before pushing
    m.push(seg({ output: 1.05, input: 30, rate: 1.1 }), 1.01);
    expect(m.segments().length).toBe(2);
    expect(m.positionAt(1.15)).toBeCloseTo(30.11, 12);
    // history before `now` is pruned
    m.push(seg({ output: 2, input: 31, rate: 1 }), 2);
    expect(m.segments().length).toBe(1);
  });
});

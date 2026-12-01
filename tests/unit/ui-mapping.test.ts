import { describe, expect, it } from 'vitest';
import { clamp, dragNorm, eqScale, heldStep, knobAngle, linearScale, pitchFromDrag, roundTo, stepValue, wheelNorm } from '../../src/renderer/ui/controls/mapping';
import { meterPos } from '../../src/renderer/ui/Meter';

describe('scales', () => {
  it('linear is invertible and clamped', () => {
    const s = linearScale(-8, 8);
    expect(s.toNorm(0)).toBe(0.5);
    expect(s.fromNorm(0.75)).toBe(4);
    expect(s.toNorm(20)).toBe(1);
    for (const v of [-8, -3.3, 0, 7.9]) expect(s.fromNorm(s.toNorm(v))).toBeCloseTo(v, 9);
  });
  it('EQ: kill at 0, unity at center, +6 at top, invertible', () => {
    const eq = eqScale(6);
    expect(eq.fromNorm(0)).toBe(-Infinity);
    expect(eq.toNorm(-Infinity)).toBe(0);
    expect(eq.fromNorm(0.5)).toBe(0);
    expect(eq.fromNorm(1)).toBe(6);
    expect(eq.fromNorm(0.25)).toBeCloseTo(-12.04, 1);
    for (const v of [-30, -12, -1, 0, 3, 6]) expect(eq.fromNorm(eq.toNorm(v))).toBeCloseTo(v, 6);
  });
  it('knob sweeps 270°', () => {
    expect(knobAngle(0)).toBe(-135);
    expect(knobAngle(0.5)).toBe(0);
    expect(knobAngle(1)).toBe(135);
  });
});

describe('gestures', () => {
  it('drag maps pixels to range, shift is finer, clamps', () => {
    expect(dragNorm(0.5, 100, { pixelsForRange: 200 })).toBe(1);
    expect(dragNorm(0.5, 100, { pixelsForRange: 200, fine: true, fineFactor: 10 })).toBeCloseTo(0.55);
    expect(dragNorm(0.1, -100, { pixelsForRange: 200 })).toBe(0);
  });
  it('wheel up increases, shift is finer', () => {
    expect(wheelNorm(0.5, -100, 0.02)).toBeCloseTo(0.52);
    expect(wheelNorm(0.5, 100, 0.02, true, 10)).toBeCloseTo(0.498);
  });
  it('keyboard steps round and clamp', () => {
    expect(stepValue(11.95, 1, 0.1, { min: -12, max: 12 }, 0.01)).toBe(12);
    expect(stepValue(0.1, 1, 0.2, { min: -12, max: 12 }, 0.01)).toBe(0.3);
    expect(stepValue(-Infinity, 1, 1, { min: -Infinity, max: 6 }, 0.1)).toBe(-23);
  });
  it('pitch ribbon drag: full width = 24 st, shift = 1/20, 0.01 resolution, clamped', () => {
    expect(pitchFromDrag(0, 400, 400, false)).toBe(12);
    expect(pitchFromDrag(0, 100, 400, false)).toBe(6);
    expect(pitchFromDrag(0, 100, 400, true)).toBe(0.3);
    expect(pitchFromDrag(2, 1, 480, true)).toBe(2);
    expect(pitchFromDrag(2, 4, 480, true)).toBe(2.01);
    expect(pitchFromDrag(-11, -400, 400, false)).toBe(-12);
  });
  it('held crossfader steps by rate × dt', () => {
    expect(heldStep(0, 1, 0.5, 1.6, -1, 1)).toBeCloseTo(0.8);
    expect(heldStep(0.9, 1, 0.5, 1.6, -1, 1)).toBe(1);
  });
  it('rounding kills float noise', () => {
    expect(roundTo(0.1 + 0.2, 0.01)).toBe(0.3);
    expect(clamp(5, 0, 1)).toBe(1);
  });
});

describe('meter scale', () => {
  it('maps dB onto 0..1', () => {
    expect(meterPos(0)).toBe(0);
    expect(meterPos(1)).toBeCloseTo(48 / 51);
    expect(meterPos(2)).toBe(1);
  });
});

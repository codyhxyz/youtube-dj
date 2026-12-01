// Segmented peak meter on canvas, updated every frame from a level getter (0..1 linear, may exceed 1).
import { useRef } from 'react';
import { fitCanvas, useFrame } from './frame';

const FLOOR_DB = -48;
const CEIL_DB = 3;

/** Linear peak → 0..1 meter position on a dB scale (−48..+3 dB). */
export function meterPos(peak: number): number {
  if (peak <= 0) return 0;
  const db = 20 * Math.log10(peak);
  return Math.max(0, Math.min(1, (db - FLOOR_DB) / (CEIL_DB - FLOOR_DB)));
}

const ZERO_DB = meterPos(1);
const MINUS_9 = meterPos(Math.pow(10, -9 / 20));

interface Props {
  read: () => number;
  orientation: 'vertical' | 'horizontal';
  className?: string;
  segments?: number;
}

export function Meter({ read, orientation, className, segments = 26 }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = useRef({ level: 0, hold: 0, holdAt: 0 });

  useFrame((now) => {
    const c = ref.current;
    if (!c) return;
    const f = fitCanvas(c);
    if (!f) return;
    const { ctx, w, h } = f;
    const st = state.current;
    const target = meterPos(read());
    // Fast attack, ~300 ms release.
    st.level = target > st.level ? target : st.level + (target - st.level) * 0.12;
    if (st.level >= st.hold || now - st.holdAt > 900) {
      st.hold = st.level;
      st.holdAt = now;
    }
    ctx.clearRect(0, 0, w, h);
    const vertical = orientation === 'vertical';
    const len = vertical ? h : w;
    const thick = vertical ? w : h;
    const gap = 1.5;
    const seg = (len - gap * (segments - 1)) / segments;
    for (let i = 0; i < segments; i++) {
      const pos = (i + 0.5) / segments;
      const lit = pos <= st.level;
      const isHold = Math.abs(pos - st.hold) < 0.5 / segments && st.hold > 0.02;
      const color = pos >= ZERO_DB ? '255,77,94' : pos >= MINUS_9 ? '242,196,76' : '97,227,176';
      ctx.fillStyle = `rgba(${color},${lit || isHold ? 0.95 : 0.1})`;
      const o = i * (seg + gap);
      if (vertical) ctx.fillRect(0, h - o - seg, thick, seg);
      else ctx.fillRect(o, 0, seg, thick);
    }
  });

  return <canvas ref={ref} className={`meter meter-${orientation} ${className ?? ''}`} aria-hidden />;
}

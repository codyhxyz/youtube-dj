// One shared requestAnimationFrame loop for every canvas (waveforms, meters, clocks).
// Draw callbacks read the engine directly; nothing here touches React state.
import { useEffect, useRef } from 'react';

type FrameFn = (nowMs: number) => void;
const fns = new Set<FrameFn>();
let rafId = 0;

function tick(now: number) {
  for (const fn of fns) fn(now);
  rafId = fns.size ? requestAnimationFrame(tick) : 0;
}

export function onFrame(fn: FrameFn): () => void {
  fns.add(fn);
  if (!rafId) rafId = requestAnimationFrame(tick);
  return () => {
    fns.delete(fn);
  };
}

/** Calls `fn` every animation frame while mounted; always the latest closure. */
export function useFrame(fn: FrameFn): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onFrame((t) => ref.current(t)), []);
}

export interface Fitted {
  ctx: CanvasRenderingContext2D;
  /** CSS pixels. */
  w: number;
  h: number;
  dpr: number;
  resized: boolean;
}

/** Sizes the backing store to the element's CSS box × devicePixelRatio and scales the context to CSS px. */
export function fitCanvas(canvas: HTMLCanvasElement): Fitted | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const bw = Math.max(1, Math.round(w * dpr));
  const bh = Math.max(1, Math.round(h * dpr));
  let resized = false;
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
    resized = true;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h, dpr, resized };
}

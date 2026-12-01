// Whole-track overview: band waveform (cached bitmap), played portion, loop, cue, hot cues, playhead. Click/drag seeks.
import { useRef, type PointerEvent } from 'react';
import type { DeckId } from '@shared/types';
import { services } from '../state/services';
import { getWaveform, waveformVersion } from '../state/waveforms';
import { fitCanvas, useFrame } from './frame';
import { CANVAS, DECK_COLOR, HOT_CUE_COLORS } from './theme';
import { drawBands } from './waveDraw';

export function Overview({ deck }: { deck: DeckId }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const cache = useRef<{ key: string; img: HTMLCanvasElement } | null>(null);
  const seeking = useRef(false);

  useFrame(() => {
    const c = ref.current;
    if (!c) return;
    const f = fitCanvas(c);
    if (!f) return;
    const { ctx, w, h, dpr } = f;
    const d = services().engine.decks[deck];
    const s = d.getState();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = CANVAS.well;
    ctx.fillRect(0, 0, w, h);
    if (!s.loaded || s.durationSec <= 0) return;
    const wf = getWaveform(deck, s.trackId);
    const dur = s.durationSec;
    const xAt = (t: number) => (t / dur) * w;

    if (wf) {
      const key = `${s.trackId}:${c.width}x${c.height}:${waveformVersion()}`;
      if (cache.current?.key !== key) {
        const img = document.createElement('canvas');
        img.width = c.width;
        img.height = c.height;
        const ictx = img.getContext('2d')!;
        ictx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const binsPerPx = wf.length / w;
        drawBands(ictx, wf, 0, w, h / 2, h / 2 - 1, (x) => x * binsPerPx, 1 / dpr);
        cache.current = { key, img };
      }
      ctx.drawImage(cache.current.img, 0, 0, w, h);
    }

    const pos = d.getPosition();
    const px = xAt(pos);
    ctx.fillStyle = CANVAS.played;
    ctx.fillRect(0, 0, px, h);

    if (s.loop) {
      ctx.fillStyle = s.loop.active ? 'rgba(80,220,170,0.35)' : 'rgba(80,220,170,0.15)';
      const a = xAt(s.loop.startSec);
      ctx.fillRect(a, 0, Math.max(2, xAt(s.loop.endSec) - a), h);
    }
    ctx.fillStyle = CANVAS.cue;
    const cx = xAt(s.cuePointSec);
    ctx.beginPath();
    ctx.moveTo(cx - 4, h);
    ctx.lineTo(cx + 4, h);
    ctx.lineTo(cx, h - 5);
    ctx.fill();
    for (const hc of s.hotCues) {
      ctx.fillStyle = HOT_CUE_COLORS[hc.index];
      const x = xAt(hc.timeSec);
      ctx.fillRect(x - 0.5, 0, 1, h);
      ctx.fillRect(x - 0.5, 0, 5, 4);
    }
    ctx.fillStyle = DECK_COLOR[deck];
    ctx.fillRect(px - 1, 0, 2, h);
  });

  const seekTo = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = services().engine.decks[deck];
    const s = d.getState();
    if (!s.loaded) return;
    const r = e.currentTarget.getBoundingClientRect();
    d.seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * s.durationSec);
  };

  return (
    <canvas
      ref={ref}
      className="overview"
      aria-label={`Deck ${deck} overview: click to seek`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        seeking.current = true;
        seekTo(e);
      }}
      onPointerMove={(e) => seeking.current && seekTo(e)}
      onPointerUp={() => (seeking.current = false)}
      onPointerCancel={() => (seeking.current = false)}
    />
  );
}

// Zoomed scrolling waveforms: Deck A above Deck B, shared center playhead. Both lanes are drawn in
// real time (track seconds ÷ rate), so synced decks' beat ticks line up across the playhead.
import { useEffect, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import type { DeckId } from '@shared/types';
import type { Deck } from '../audio/api';
import { services } from '../state/services';
import { useApp } from '../state/store';
import { getWaveform } from '../state/waveforms';
import { deckDropProps } from './dnd';
import { fitCanvas, useFrame } from './frame';
import { CANVAS, DECK_COLOR, HOT_CUE_COLORS } from './theme';
import { drawBands } from './waveDraw';

const ZOOM_MIN = 2;
const ZOOM_MAX = 48;
const LANES: DeckId[] = ['A', 'B'];

function clampZoom(z: number) {
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
}

function drawLane(ctx: CanvasRenderingContext2D, deck: Deck, top: number, w: number, h: number, zoomSec: number, step: number) {
  const s = deck.getState();
  const cx = w / 2;
  const mid = top + h / 2;
  ctx.fillStyle = CANVAS.well;
  ctx.fillRect(0, top, w, h);
  // Center line.
  ctx.fillStyle = CANVAS.grid;
  ctx.fillRect(0, mid - 0.5, w, 1);

  const label = (text: string) => {
    ctx.fillStyle = 'rgba(201,205,220,0.5)';
    ctx.font = '500 13px "Avenir Next Condensed", "Avenir Next", system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(text, cx, mid + 4);
  };

  if (!s.loaded) {
    const load = useApp.getState().deckLoad[deck.id];
    label(load.phase === 'error' ? `Deck ${deck.id}: load failed` : load.phase !== 'idle' ? `Loading ${load.meta?.title ?? ''}…` : `Deck ${deck.id} is empty. Drop a track here or press its load button.`);
    return;
  }
  const pos = deck.getPosition();
  const rate = s.rate || 1;
  const pxPerSec = w / zoomSec / rate; // px per *track* second
  const tAt = (x: number) => pos + (x - cx) / pxPerSec;
  const xAt = (t: number) => cx + (t - pos) * pxPerSec;

  // Loop region under everything.
  if (s.loop) {
    const a = xAt(s.loop.startSec);
    const b = xAt(s.loop.endSec);
    if (b > 0 && a < w) {
      ctx.fillStyle = s.loop.active ? CANVAS.loop : 'rgba(80,220,170,0.06)';
      ctx.fillRect(a, top, b - a, h);
      ctx.fillStyle = s.loop.active ? CANVAS.loopEdge : 'rgba(80,220,170,0.35)';
      ctx.fillRect(a - 1, top, 2, h);
      ctx.fillRect(b - 1, top, 2, h);
    }
  }

  const wf = getWaveform(deck.id, s.trackId);
  if (wf) {
    drawBands(ctx, wf, 0, w, mid, h / 2 - 3, (x) => tAt(x) * wf.binsPerSecond, step);
  } else {
    label('Drawing waveform…');
  }

  // Beatgrid: ticks every beat, full-height downbeat lines every 4.
  const bpm = s.analysis?.bpm;
  if (bpm) {
    const beat = 60 / bpm;
    const first = s.analysis?.firstBeatSec ?? 0;
    const k0 = Math.ceil((tAt(0) - first) / beat);
    const k1 = Math.floor((tAt(w) - first) / beat);
    for (let k = k0; k <= k1; k++) {
      const x = Math.round(xAt(first + k * beat)) + 0.5;
      const down = ((k % 4) + 4) % 4 === 0;
      if (down) {
        ctx.fillStyle = 'rgba(240,244,255,0.13)';
        ctx.fillRect(x - 0.5, top, 1, h);
      }
      ctx.fillStyle = down ? CANVAS.downbeat : CANVAS.beat;
      const len = down ? 9 : 5;
      ctx.fillRect(x - (down ? 1 : 0.5), top, down ? 2 : 1, len);
      ctx.fillRect(x - (down ? 1 : 0.5), top + h - len, down ? 2 : 1, len);
    }
  }

  // Played side dims slightly.
  ctx.fillStyle = 'rgba(16,18,25,0.28)';
  ctx.fillRect(0, top, cx, h);

  // Cue point.
  const cxCue = xAt(s.cuePointSec);
  if (cxCue > -8 && cxCue < w + 8) {
    ctx.fillStyle = CANVAS.cue;
    ctx.fillRect(cxCue - 0.75, top, 1.5, h);
    ctx.beginPath();
    ctx.moveTo(cxCue - 6, top + h);
    ctx.lineTo(cxCue + 6, top + h);
    ctx.lineTo(cxCue, top + h - 7);
    ctx.fill();
  }
  // Hot cues.
  ctx.font = '700 10px "DIN Alternate", "Avenir Next Condensed", system-ui';
  ctx.textAlign = 'left';
  for (const hc of s.hotCues) {
    const x = xAt(hc.timeSec);
    if (x < -20 || x > w + 2) continue;
    const color = HOT_CUE_COLORS[hc.index];
    ctx.fillStyle = color;
    ctx.fillRect(x - 0.75, top, 1.5, h);
    ctx.fillRect(x, top, 14, 13);
    ctx.fillStyle = '#14161d';
    ctx.fillText(String(hc.index + 1), x + 4, top + 10.5);
  }
}

export function Waveforms() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const zoomSec = useApp((s) => s.zoomSec);
  const [dropOver, setDropOver] = useState<DeckId | null>(null);
  const drag = useRef<{ deck: DeckId; x: number; pos: number; playing: boolean; lastX: number; lastT: number; pxPerSec: number } | null>(null);

  useFrame(() => {
    const c = canvas.current;
    if (!c) return;
    const f = fitCanvas(c);
    if (!f) return;
    const { ctx, w, h, dpr } = f;
    const { engine } = services();
    const zoom = useApp.getState().zoomSec;
    const laneH = (h - 2) / 2;
    ctx.clearRect(0, 0, w, h);
    drawLane(ctx, engine.decks.A, 0, w, laneH, zoom, 1 / dpr);
    drawLane(ctx, engine.decks.B, laneH + 2, w, laneH, zoom, 1 / dpr);
    // Shared playhead.
    const cx = Math.round(w / 2);
    ctx.fillStyle = CANVAS.playhead;
    ctx.fillRect(cx - 1, 0, 2, h);
    ctx.beginPath();
    ctx.moveTo(cx - 6, 0);
    ctx.lineTo(cx + 6, 0);
    ctx.lineTo(cx, 7);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 6, h);
    ctx.lineTo(cx + 6, h);
    ctx.lineTo(cx, h - 7);
    ctx.fill();
  });

  useEffect(() => {
    const c = canvas.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      useApp.setState((s) => ({ zoomSec: clampZoom(s.zoomSec * Math.exp(e.deltaY * 0.0015)) }));
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, []);

  const laneOf = (e: PointerEvent | DragEvent): DeckId => {
    const r = canvas.current!.getBoundingClientRect();
    return e.clientY - r.top < r.height / 2 ? 'A' : 'B';
  };

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const deckId = laneOf(e);
    const deck = services().engine.decks[deckId];
    const s = deck.getState();
    if (!s.loaded) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const w = e.currentTarget.clientWidth;
    drag.current = { deck: deckId, x: e.clientX, pos: deck.getPosition(), playing: s.playing, lastX: e.clientX, lastT: performance.now(), pxPerSec: w / useApp.getState().zoomSec / (s.rate || 1) };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const deck = services().engine.decks[d.deck];
    if (!d.playing) {
      deck.seek(d.pos - (e.clientX - d.x) / d.pxPerSec);
      return;
    }
    // Playing: drag velocity becomes a temporary rate bend (drag right = slow down / back).
    const t = performance.now();
    const dt = Math.max(1, t - d.lastT) / 1000;
    const trackSecPerSec = -(e.clientX - d.lastX) / d.pxPerSec / dt;
    const rate = deck.getState().rate || 1;
    deck.bend(Math.max(0.25, Math.min(2.5, 1 + trackSecPerSec / rate)));
    d.lastX = e.clientX;
    d.lastT = t;
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.playing) services().engine.decks[d.deck].bend(1);
  };

  const dropA = deckDropProps('A', (o) => setDropOver(o ? 'A' : null));
  const dropB = deckDropProps('B', (o) => setDropOver(o ? 'B' : null));

  return (
    <section className="waves" aria-label="Zoomed waveforms">
      <div className="waves-lanes">
        {LANES.map((id) => (
          <div key={id} className={`waves-tag deck-${id}`} style={{ color: DECK_COLOR[id] }}>
            {id}
          </div>
        ))}
      </div>
      <canvas
        ref={canvas}
        className="waves-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDragOver={(e) => (laneOf(e) === 'A' ? dropA : dropB).onDragOver(e)}
        onDragLeave={() => setDropOver(null)}
        onDrop={(e) => (laneOf(e) === 'A' ? dropA : dropB).onDrop(e)}
      />
      {dropOver && <div className={`waves-drop lane-${dropOver}`}>Load into deck {dropOver}</div>}
      <div className="waves-zoom" role="group" aria-label="Waveform zoom">
        <button type="button" aria-label="Zoom out" onClick={() => useApp.setState((s) => ({ zoomSec: clampZoom(s.zoomSec * 1.5) }))}>
          −
        </button>
        <span>{zoomSec < 10 ? zoomSec.toFixed(1) : Math.round(zoomSec)} s</span>
        <button type="button" aria-label="Zoom in" onClick={() => useApp.setState((s) => ({ zoomSec: clampZoom(s.zoomSec / 1.5) }))}>
          +
        </button>
      </div>
    </section>
  );
}

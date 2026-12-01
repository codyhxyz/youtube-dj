// Linear fader (vertical or horizontal): drag the cap (relative) or press the track (jump), wheel,
// shift = fine, double-click reset, arrow keys, value tooltip.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { clamp, dragNorm, roundTo, wheelNorm, type Scale } from './mapping';

export interface FaderProps {
  label: string;
  value: number;
  scale: Scale;
  defaultValue: number;
  onChange: (v: number) => void;
  format: (v: number) => string;
  orientation: 'vertical' | 'horizontal';
  step: number;
  fineStep?: number;
  precision?: number;
  /** Vertical only: max at the bottom (CDJ tempo fader: pull toward you = faster). */
  invert?: boolean;
  accent?: string;
  /** Marks along the track, in normalized 0..1 positions. */
  marks?: number[];
  className?: string;
  /** Rendered inside the track (e.g. a meter). */
  children?: ReactNode;
}

export function Fader(p: FaderProps) {
  const { precision = 0.001 } = p;
  const norm = p.scale.toNorm(p.value);
  const vertical = p.orientation === 'vertical';
  const [active, setActive] = useState(false);
  const [hover, setHover] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pos: number; norm: number; fine: boolean } | null>(null);
  const latest = useRef(p);
  latest.current = p;

  // Direction: +1 means moving the pointer "forward" (up for vertical, right for horizontal) increases the value.
  const dir = vertical ? (p.invert ? -1 : 1) : 1;
  const emit = (n: number) => latest.current.onChange(roundTo(latest.current.scale.fromNorm(n), precision));
  const pointerPos = (e: { clientX: number; clientY: number }) => (vertical ? -e.clientY : e.clientX);

  useEffect(() => {
    const node = track.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = latest.current.scale.toNorm(latest.current.value);
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? -e.deltaX : e.deltaY;
      emit(wheelNorm(cur, delta * (vertical && latest.current.invert ? -1 : 1), 0.02, e.shiftKey));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [vertical]);

  const lengthPx = () => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(1, (vertical ? r.height : r.width) - 18);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    let start = norm;
    const onCap = (e.target as HTMLElement).closest('.fader-cap');
    if (!onCap) {
      const r = track.current!.getBoundingClientRect();
      const t = vertical ? (r.bottom - 9 - e.clientY) / (r.height - 18) : (e.clientX - r.left - 9) / (r.width - 18);
      start = clamp(dir === -1 ? 1 - t : t, 0, 1);
      emit(start);
    }
    drag.current = { pos: pointerPos(e), norm: start, fine: e.shiftKey };
    setActive(true);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.fine !== e.shiftKey) {
      drag.current = { pos: pointerPos(e), norm: p.scale.toNorm(p.value), fine: e.shiftKey };
      return;
    }
    emit(dragNorm(d.norm, dir * (pointerPos(e) - d.pos), { pixelsForRange: lengthPx(), fine: e.shiftKey, fineFactor: 8 }));
  };
  const end = () => {
    drag.current = null;
    setActive(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? (p.fineStep ?? p.step / 10) : p.step;
    let next: number | null = null;
    const up = vertical && p.invert ? -1 : 1;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = p.value + step * (e.key === 'ArrowUp' ? up : 1);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = p.value - step * (e.key === 'ArrowDown' ? up : 1);
    else if (e.key === 'Home') next = p.scale.min;
    else if (e.key === 'End') next = p.scale.max;
    else if (e.key === 'Backspace' || e.key === 'Delete') next = p.defaultValue;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    p.onChange(roundTo(clamp(next, p.scale.min, p.scale.max), precision));
  };

  const posNorm = dir === -1 ? 1 - norm : norm;
  const style = { '--accent': p.accent, '--pos': posNorm } as CSSProperties;
  const text = p.format(p.value);
  return (
    <div
      ref={track}
      className={`fader fader-${p.orientation} ${active ? 'is-active' : ''} ${p.className ?? ''}`}
      style={style}
      role="slider"
      tabIndex={0}
      aria-label={p.label}
      aria-orientation={p.orientation}
      aria-valuemin={p.scale.min}
      aria-valuemax={p.scale.max}
      aria-valuenow={p.value}
      aria-valuetext={text}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => p.onChange(p.defaultValue)}
      onKeyDown={onKeyDown}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <div className="fader-slot" />
      {p.marks?.map((m) => (
        <div key={m} className="fader-mark" style={{ '--m': m } as CSSProperties} />
      ))}
      {p.children}
      <div className="fader-cap" />
      {(active || hover) && <span className="tip">{text}</span>}
    </div>
  );
}

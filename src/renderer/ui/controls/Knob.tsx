// Rotary knob: vertical drag, wheel, shift = fine, double-click reset, arrow keys, value tooltip.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { clamp, dragNorm, knobAngle, roundTo, wheelNorm, type Scale } from './mapping';

export interface KnobProps {
  label: string;
  value: number;
  scale: Scale;
  defaultValue: number;
  onChange: (v: number) => void;
  format: (v: number) => string;
  /** Keyboard step in value units, and the fine step with shift. */
  step: number;
  fineStep?: number;
  /** Rounding of emitted values. */
  precision?: number;
  size?: number;
  /** Arc starts at 12 o'clock (filter, trim, EQ). */
  bipolar?: boolean;
  accent?: string;
  /** Visually hide the label (it's still the accessible name). */
  hideLabel?: boolean;
  className?: string;
}

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

export function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  if (Math.abs(to - from) < 0.01) return '';
  const a = polar(cx, cy, r, Math.min(from, to));
  const b = polar(cx, cy, r, Math.max(from, to));
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  return `M ${a.x} ${a.y} A ${r} ${r} 0 ${large} 1 ${b.x} ${b.y}`;
}

export function Knob(p: KnobProps) {
  const { size = 34, precision = 0.01 } = p;
  const norm = p.scale.toNorm(p.value);
  const [active, setActive] = useState(false);
  const [hover, setHover] = useState(false);
  const drag = useRef<{ y: number; norm: number; fine: boolean } | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const latest = useRef(p);
  latest.current = p;

  const emit = (n: number) => {
    const { scale, onChange } = latest.current;
    const v = scale.fromNorm(n);
    onChange(Number.isFinite(v) ? roundTo(v, precision) : v);
  };

  useEffect(() => {
    const node = el.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = latest.current.scale.toNorm(latest.current.value);
      emit(wheelNorm(cur, e.deltaY, 0.03, e.shiftKey));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, norm, fine: e.shiftKey };
    setActive(true);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.fine !== e.shiftKey) {
      // Re-base when shift toggles mid-drag so the value doesn't jump.
      drag.current = { y: e.clientY, norm: p.scale.toNorm(p.value), fine: e.shiftKey };
      return;
    }
    emit(dragNorm(d.norm, d.y - e.clientY, { pixelsForRange: 200, fine: e.shiftKey, fineFactor: 8 }));
  };
  const end = () => {
    drag.current = null;
    setActive(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? (p.fineStep ?? p.step / 10) : p.step;
    const lo = Number.isFinite(p.scale.min) ? p.scale.min : -60;
    const cur = Number.isFinite(p.value) ? p.value : lo;
    let next: number | null = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = cur + step;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = cur - step;
    else if (e.key === 'Home') next = p.scale.min;
    else if (e.key === 'End') next = p.scale.max;
    else if (e.key === 'Backspace' || e.key === 'Delete') next = p.defaultValue;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    p.onChange(Number.isFinite(next) ? roundTo(clamp(next, p.scale.min, p.scale.max), precision) : next);
  };

  const c = size / 2;
  const r = c - 3;
  const angle = knobAngle(norm);
  const from = p.bipolar ? 0 : -135;
  const tip = polar(c, c, r - 5, angle);
  const style = { '--accent': p.accent, width: size } as CSSProperties;
  const text = p.format(p.value);

  return (
    <div
      ref={el}
      className={`knob ${active ? 'is-active' : ''} ${p.className ?? ''}`}
      style={style}
      role="slider"
      tabIndex={0}
      aria-label={p.label}
      aria-valuemin={Number.isFinite(p.scale.min) ? p.scale.min : undefined}
      aria-valuemax={p.scale.max}
      aria-valuenow={Number.isFinite(p.value) ? p.value : undefined}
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
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={c} cy={c} r={r - 3.5} className="knob-cap" />
        <path d={arcPath(c, c, r, -135, 135)} className="knob-track" />
        <path d={arcPath(c, c, r, from, angle)} className="knob-value" />
        <line x1={c} y1={c} x2={tip.x} y2={tip.y} className="knob-pointer" />
      </svg>
      {!p.hideLabel && <span className="knob-label">{p.label}</span>}
      {(active || hover) && <span className="tip">{text}</span>}
    </div>
  );
}

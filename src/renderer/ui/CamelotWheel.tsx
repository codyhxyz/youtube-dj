// Camelot wheel: this deck's effective key filled, the other deck's key ringed in its deck color,
// harmonically compatible keys lit. Outer ring = major (B), inner = minor (A).
import type { ReactElement } from 'react';
import type { DeckId } from '@shared/types';
import { camelotColor, camelotCompat } from '../state/music';
import { DECK_COLOR } from './theme';

interface Props {
  size: number;
  current: string | null;
  other: string | null;
  otherDeck: DeckId;
}

function seg(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const p = (r: number, a: number) => {
    const t = ((a - 90) * Math.PI) / 180;
    return `${cx + r * Math.cos(t)} ${cy + r * Math.sin(t)}`;
  };
  return `M ${p(r1, a0)} A ${r1} ${r1} 0 0 1 ${p(r1, a1)} L ${p(r0, a1)} A ${r0} ${r0} 0 0 0 ${p(r0, a0)} Z`;
}

export function CamelotWheel({ size, current, other, otherDeck }: Props) {
  const c = size / 2;
  const R = c - 2;
  const mid = R * 0.66;
  const inner = R * 0.34;
  const cells: ReactElement[] = [];
  const rings: ReactElement[] = [];
  for (let n = 1; n <= 12; n++) {
    // 12 at the top, numbers run clockwise.
    const a0 = (n % 12) * 30 - 15;
    const a1 = a0 + 30;
    for (const letter of ['B', 'A'] as const) {
      const code = `${n}${letter}`;
      const [r0, r1] = letter === 'B' ? [mid + 1, R] : [inner, mid - 1];
      const isCur = code === current;
      const compat = current ? camelotCompat(current, code) : null;
      const alpha = isCur ? 1 : compat ? 0.6 : current ? 0.13 : 0.3;
      const d = seg(c, c, r0, r1, a0 + 1.2, a1 - 1.2);
      cells.push(<path key={code} d={d} fill={camelotColor(code, alpha)} />);
      if (code === other) rings.push(<path key={`o${code}`} d={d} fill="none" stroke={DECK_COLOR[otherDeck]} strokeWidth={2} />);
      if (isCur) rings.push(<path key={`c${code}`} d={d} fill="none" stroke="#fff" strokeWidth={1.5} />);
    }
  }
  const label = current ? current : '—';
  return (
    <svg className="wheel" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Camelot wheel, ${label}`}>
      {cells}
      {rings}
      <text x={c} y={c + 4} textAnchor="middle" className="wheel-center">
        {label}
      </text>
    </svg>
  );
}

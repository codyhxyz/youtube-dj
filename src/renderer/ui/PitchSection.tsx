// The pitch section: the reason this app exists. Big signed readout, effective key badge,
// Camelot wheel, and the key ribbon — a long fine-control slider whose 25 semitone cells are
// colored by the key you'd land in, with dots on the cells that mix with the other deck.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { DeckId, MusicalKey } from '@shared/types';
import { camelotColor, camelotCompat, camelotInk, keyName, transposeKey } from '../state/music';
import { services } from '../state/services';
import { useApp } from '../state/store';
import { CamelotWheel } from './CamelotWheel';
import { clamp, pitchFromDrag, roundTo } from './controls/mapping';
import { formatSemis } from './format';
import { DECK_COLOR } from './theme';

const CELLS = Array.from({ length: 25 }, (_, i) => i - 12);

interface RibbonProps {
  deck: DeckId;
  value: number;
  onChange: (v: number) => void;
  baseKey: MusicalKey | null;
  /** Extra shift heard because key lock is off. */
  vinyl: number;
  otherKey: string | null;
  otherDeck: DeckId;
}

export function PitchRibbon({ deck, value, onChange, baseKey, vinyl, otherKey, otherDeck }: RibbonProps) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; start: number; moved: boolean; fine: boolean; cell: number } | null>(null);
  const [active, setActive] = useState(false);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  useEffect(() => {
    const node = ref.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY;
      const step = e.shiftKey ? 0.01 : 0.1;
      const { value: v, onChange: set } = latest.current;
      set(roundTo(clamp(v + Math.sign(d) * step, -12, 12), 0.01));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  const cellAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.round(clamp(((clientX - r.left) / r.width) * 25 - 12.5, -12, 12));
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, start: value, moved: false, fine: e.shiftKey, cell: cellAt(e.clientX) };
    setActive(true);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < 3) return;
    if (d.fine !== e.shiftKey || !d.moved) {
      drag.current = { ...d, x: e.clientX, start: value, moved: true, fine: e.shiftKey };
      return;
    }
    onChange(pitchFromDrag(d.start, e.clientX - d.x, ref.current!.clientWidth, e.shiftKey));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    setActive(false);
    // A click without a drag snaps straight to that semitone.
    if (d && !d.moved) onChange(d.cell);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = value + (e.shiftKey ? 0.01 : 0.1);
    else if (e.key === 'ArrowLeft') next = value - (e.shiftKey ? 0.01 : 0.1);
    else if (e.key === 'ArrowUp' || e.key === 'PageUp') next = value + 1;
    else if (e.key === 'ArrowDown' || e.key === 'PageDown') next = value - 1;
    else if (e.key === 'Home') next = -12;
    else if (e.key === 'End') next = 12;
    else if (e.key === 'Backspace' || e.key === 'Delete') next = 0;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(roundTo(clamp(next, -12, 12), 0.01));
  };

  const thumb = ((value + 12.5) / 25) * 100;
  const current = Math.round(value);
  return (
    <div className="ribbon-wrap">
      <div
        ref={ref}
        className={`ribbon ${active ? 'is-active' : ''}`}
        role="slider"
        tabIndex={0}
        aria-label={`Deck ${deck} pitch`}
        aria-valuemin={-12}
        aria-valuemax={12}
        aria-valuenow={value}
        aria-valuetext={`${formatSemis(value)} semitones`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => onChange(0)}
        onKeyDown={onKeyDown}
      >
        {CELLS.map((n) => {
          const code = baseKey ? transposeKey(baseKey, n + vinyl).camelot : null;
          const compat = camelotCompat(code, otherKey);
          const isCur = n === current;
          const style = {
            background: camelotColor(code, isCur ? 0.95 : compat ? 0.42 : 0.17),
            color: isCur ? camelotInk(code) : 'rgba(231,233,240,0.62)',
            '--other': DECK_COLOR[otherDeck],
          } as CSSProperties;
          return (
            <div key={n} className={`ribbon-cell ${isCur ? 'is-cur' : ''} ${n === 0 ? 'is-zero' : ''}`} style={style}>
              <span>{code ?? ''}</span>
              {compat && <i className={`ribbon-dot ${compat}`} />}
            </div>
          );
        })}
        <div className="ribbon-thumb" style={{ left: `${thumb}%` }} />
      </div>
      <div className="ribbon-scale" aria-hidden>
        {[-12, -6, 0, 6, 12].map((n) => (
          <span key={n} style={{ left: `${((n + 12.5) / 25) * 100}%` }}>
            {n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0'}
          </span>
        ))}
      </div>
    </div>
  );
}

export function PitchSection({ id }: { id: DeckId }) {
  const other: DeckId = id === 'A' ? 'B' : 'A';
  const s = useApp((st) => st.decks[id]);
  const o = useApp((st) => st.decks[other]);
  const analyzing = useApp((st) => st.deckLoad[id].phase === 'analyzing');
  const deck = services().engine.decks[id];
  const set = (v: number) => deck.setPitchSemis(roundTo(clamp(v, -12, 12), 0.01));

  const eff = s.effectiveKey;
  const base = s.analysis?.key ?? null;
  const vinyl = s.effectiveSemis - s.pitchSemis;
  const heardDiffers = Math.abs(vinyl) >= 0.005;
  const shifted = Math.abs(s.pitchSemis) >= 0.005;
  const effCode = eff?.camelot ?? null;
  const badgeStyle = { background: camelotColor(effCode), color: camelotInk(effCode) } as CSSProperties;

  return (
    <section className="pitch" aria-label={`Deck ${id} pitch`}>
      <div className="pitch-top">
        <div className="pitch-read">
          <div className="pitch-caption">Pitch</div>
          <div className={`pitch-value ${shifted ? 'is-shifted' : ''}`} aria-live="polite">
            {formatSemis(s.pitchSemis)}
            <small>st</small>
          </div>
          <div className="pitch-heard">{heardDiffers ? `Heard ${formatSemis(s.effectiveSemis)} st, key lock off` : s.keyLock ? 'Key lock on' : 'Key lock off'}</div>
        </div>
        <div className="pitch-key">
          <div className={`key-badge ${eff ? '' : 'is-empty'}`} style={badgeStyle} title="Effective key after pitch shift">
            <b>{eff ? keyName(eff) : analyzing ? '…' : '—'}</b>
            <span>{effCode ?? (analyzing ? 'Detecting' : 'No key')}</span>
          </div>
          <div className="key-orig">{base ? `Track key ${keyName(base)} · ${base.camelot}` : s.loaded ? (analyzing ? 'Detecting key…' : 'Key unknown') : ''}</div>
        </div>
        <CamelotWheel size={86} current={effCode} other={o.effectiveKey?.camelot ?? null} otherDeck={other} />
      </div>
      <PitchRibbon deck={id} value={s.pitchSemis} onChange={set} baseKey={base} vinyl={vinyl} otherKey={o.effectiveKey?.camelot ?? null} otherDeck={other} />
      <div className="pitch-steps" role="group" aria-label="Pitch steps">
        <button type="button" onClick={() => set(s.pitchSemis - 1)} title="Down one semitone">
          −1 st
        </button>
        <button type="button" onClick={() => set(s.pitchSemis - 0.1)} title="Down 10 cents">
          −10¢
        </button>
        <button type="button" className="pitch-reset" onClick={() => set(0)} disabled={!shifted} title="Reset pitch">
          Reset
        </button>
        <button type="button" onClick={() => set(s.pitchSemis + 0.1)} title="Up 10 cents">
          +10¢
        </button>
        <button type="button" onClick={() => set(s.pitchSemis + 1)} title="Up one semitone">
          +1 st
        </button>
      </div>
    </section>
  );
}

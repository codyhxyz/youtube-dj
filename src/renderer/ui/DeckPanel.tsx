// One deck: header, overview, tempo column, pitch section, performance row, transport, hot cues, loops.
// Deck B mirrors Deck A (tempo and transport on the outer edge).
import { useRef, useState, type CSSProperties } from 'react';
import type { DeckId, TempoRange } from '@shared/types';
import { updateSettings } from '../state/actions';
import { loadTrack } from '../state/loader';
import { services } from '../state/services';
import { setDeckError, useApp } from '../state/store';
import { Fader } from './controls/Fader';
import { HoldButton } from './controls/HoldButton';
import { linearScale } from './controls/mapping';
import { deckDropProps } from './dnd';
import { EssentialsDeck } from './Essentials';
import { formatBpm, formatPct, formatRemaining, formatSpeed, formatTime } from './format';
import { useFrame } from './frame';
import { Overview } from './Overview';
import { PitchSection } from './PitchSection';
import { DECK_COLOR, HOT_CUE_COLORS } from './theme';

const LOOP_SIZES: [number, string][] = [
  [0.25, '¼'],
  [0.5, '½'],
  [1, '1'],
  [2, '2'],
  [4, '4'],
  [8, '8'],
  [16, '16'],
  [32, '32'],
];
const RANGES: TempoRange[] = [8, 16, 50];

function DeckHeader({ id }: { id: DeckId }) {
  const s = useApp((st) => st.decks[id]);
  const load = useApp((st) => st.deckLoad[id]);
  const error = useApp((st) => st.deckErrors[id]);
  const opening = useApp((st) => st.openingLink[id]);
  const dl = useApp((st) => (load.meta ? st.downloads[load.meta.id] : undefined));
  const elapsed = useRef<HTMLSpanElement>(null);
  const remaining = useRef<HTMLSpanElement>(null);

  useFrame(() => {
    const d = services().engine.decks[id];
    const st = d.getState();
    const pos = st.loaded ? d.getPosition() : 0;
    if (elapsed.current) elapsed.current.textContent = formatTime(pos, true);
    if (remaining.current) remaining.current.textContent = formatRemaining(pos, st.durationSec, true);
  });

  const meta = load.meta;
  let status: string | null = null;
  if (opening) status = 'Opening link…';
  else if (load.phase === 'downloading') status = dl?.phase === 'downloading' ? `Downloading ${Math.round(dl.percent)}% ${formatSpeed(dl.speed)}` : 'Starting download…';
  else if (load.phase === 'decoding') status = 'Decoding…';
  else if (load.phase === 'analyzing') status = 'Analyzing beats and key…';

  return (
    <header className="deck-head">
      <div className="deck-art" style={meta?.thumbnailUrl ? { backgroundImage: `url("${meta.thumbnailUrl}")` } : undefined}>
        <span className="deck-letter" style={{ color: DECK_COLOR[id] }}>
          {id}
        </span>
      </div>
      <div className="deck-titles">
        {meta ? (
          <>
            <div className="deck-title" title={meta.title}>
              {meta.title}
            </div>
            <div className="deck-sub">
              {error ? (
                <span className="deck-alert" role="alert">
                  <span title={error}>{error}</span>
                  <button type="button" aria-label="Dismiss" onClick={() => setDeckError(id, null)}>
                    ×
                  </button>
                </span>
              ) : load.phase === 'error' ? (
                <span className="deck-err" title={load.error ?? ''}>
                  {load.error}
                  <button type="button" className="link" onClick={() => void loadTrack(id, meta)}>
                    Retry
                  </button>
                </span>
              ) : (
                <>
                  <span className="deck-channel">{meta.channel}</span>
                  {status && <span className="deck-status">{status}</span>}
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="deck-title is-empty">No track loaded</div>
            <div className="deck-sub">
              {error ? (
                <span className="deck-alert" role="alert">
                  <span title={error}>{error}</span>
                  <button type="button" aria-label="Dismiss" onClick={() => setDeckError(id, null)}>
                    ×
                  </button>
                </span>
              ) : (
                (status ?? 'Paste a YouTube link (⌘V) or drop one here.')
              )}
            </div>
          </>
        )}
      </div>
      <div className="deck-time">
        <span ref={elapsed} className="t-elapsed">
          0:00.0
        </span>
        <span ref={remaining} className="t-remaining">
          {formatRemaining(0, s.durationSec, true)}
        </span>
      </div>
    </header>
  );
}

function TempoColumn({ id }: { id: DeckId }) {
  const s = useApp((st) => st.decks[id]);
  const deck = services().engine.decks[id];
  const range = s.tempoRange;
  const scale = linearScale(-range, range);
  return (
    <div className="tempo">
      <div className="bpm-read" title="Effective BPM">
        <b>{formatBpm(s.effectiveBpm)}</b>
        <span>{s.analysis?.bpm ? `BPM · ${s.analysis.bpm.toFixed(1)} orig` : 'BPM'}</span>
      </div>
      <div className={`tempo-pct ${Math.abs(s.tempoPct) >= 0.005 ? 'is-moved' : ''}`}>{formatPct(s.tempoPct)}</div>
      <div className="tempo-body">
        <Fader
          label={`Deck ${id} tempo`}
          orientation="vertical"
          invert
          value={s.tempoPct}
          scale={scale}
          defaultValue={0}
          onChange={(v) => deck.setTempoPct(v)}
          format={(v) => formatPct(v)}
          step={range / 100}
          fineStep={0.01}
          precision={0.01}
          accent={DECK_COLOR[id]}
          marks={[0, 0.25, 0.5, 0.75, 1]}
          className="tempo-fader"
        />
        <div className="tempo-side">
          <div className="seg" role="radiogroup" aria-label="Tempo range">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={range === r}
                className={range === r ? 'is-on' : ''}
                onClick={() => {
                  deck.setTempoRange(r);
                  void updateSettings({ tempoRange: r });
                }}
              >
                ±{r}
              </button>
            ))}
          </div>
          <button type="button" className="btn-sm" onClick={() => deck.setTempoPct(0)} disabled={s.tempoPct === 0} title="Reset tempo to 0%">
            Reset
          </button>
        </div>
      </div>
    </div>
  );
}

function PerformanceRow({ id }: { id: DeckId }) {
  const other: DeckId = id === 'A' ? 'B' : 'A';
  const s = useApp((st) => st.decks[id]);
  const { engine } = services();
  const deck = engine.decks[id];
  return (
    <div className="perf">
      <button type="button" className={`btn lamp ${s.keyLock ? 'is-on lamp-key' : ''}`} aria-pressed={s.keyLock} onClick={() => deck.setKeyLock(!s.keyLock)} title="Key lock: tempo changes keep the pitch">
        Key lock
      </button>
      <button type="button" className="btn" onClick={() => deck.syncTo(engine.decks[other])} title={`Match BPM and beat phase to deck ${other}`}>
        Sync
      </button>
      <button type="button" className="btn btn-key" onClick={() => deck.keySyncTo(engine.decks[other])} title={`Shift pitch to a key that mixes with deck ${other}`}>
        Key sync
      </button>
      <div className="nudge" role="group" aria-label="Nudge">
        <HoldButton className="btn" aria-label="Nudge slower" onPress={() => deck.nudge(-1)} onRelease={() => deck.nudge(0)}>
          ‹
        </HoldButton>
        <HoldButton className="btn" aria-label="Nudge faster" onPress={() => deck.nudge(1)} onRelease={() => deck.nudge(0)}>
          ›
        </HoldButton>
      </div>
      <button
        type="button"
        className={`btn lamp ${s.quantize ? 'is-on' : ''}`}
        aria-pressed={s.quantize}
        onClick={() => {
          deck.setQuantize(!s.quantize);
          void updateSettings({ quantize: !s.quantize });
        }}
        title="Quantize cues and loops to the beat"
      >
        Quantize
      </button>
    </div>
  );
}

function Transport({ id }: { id: DeckId }) {
  const s = useApp((st) => st.decks[id]);
  const deck = services().engine.decks[id];
  const loop = s.loop;
  return (
    <div className="transport">
      <div className="tp-main">
        <HoldButton className={`btn-cue ${s.loaded && !s.playing ? 'is-armed' : ''}`} onPress={() => deck.cueDown()} onRelease={() => deck.cueUp()} disabled={!s.loaded}>
          Cue
        </HoldButton>
        <button type="button" className={`btn-play ${s.playing ? 'is-on' : ''}`} aria-pressed={s.playing} onClick={() => deck.togglePlay()} disabled={!s.loaded} aria-label={s.playing ? 'Pause' : 'Play'}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
            <path d="M5 4 L13 12 L5 20 Z" fill="currentColor" />
            <rect x="15" y="4" width="2.6" height="16" fill="currentColor" />
            <rect x="19.4" y="4" width="2.6" height="16" fill="currentColor" />
          </svg>
        </button>
      </div>
      <div className="tp-grid">
        <div className="pads" role="group" aria-label="Hot cues (shift-click deletes)">
          {Array.from({ length: 8 }, (_, i) => {
            const hc = s.hotCues.find((h) => h.index === i);
            const style = { '--pad': HOT_CUE_COLORS[i] } as CSSProperties;
            return (
              <button
                key={i}
                type="button"
                className={`pad ${hc ? 'is-set' : ''}`}
                style={style}
                disabled={!s.loaded}
                onClick={(e) => (e.shiftKey && hc ? deck.deleteHotCue(i) : deck.hotCue(i))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (hc) deck.deleteHotCue(i);
                }}
                title={hc ? `Hot cue ${i + 1} at ${formatTime(hc.timeSec, true)}. Shift-click to delete.` : `Set hot cue ${i + 1}`}
              >
                <b>{i + 1}</b>
                {hc && <span>{formatTime(hc.timeSec)}</span>}
              </button>
            );
          })}
        </div>
        <div className="loops">
          <div className="seg loop-sizes" role="group" aria-label="Beat loop">
            {LOOP_SIZES.map(([beats, label]) => (
              <button key={beats} type="button" className={loop?.active && loop.beats === beats ? 'is-on' : ''} onClick={() => deck.beatLoop(beats)} disabled={!s.loaded} title={`${label}-beat loop`}>
                {label}
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Loop edit">
            <button type="button" onClick={() => deck.loopIn()} disabled={!s.loaded}>
              In
            </button>
            <button type="button" onClick={() => deck.loopOut()} disabled={!s.loaded}>
              Out
            </button>
            <button type="button" onClick={() => deck.loopHalve()} disabled={!loop} title="Halve loop">
              ÷2
            </button>
            <button type="button" onClick={() => deck.loopDouble()} disabled={!loop} title="Double loop">
              ×2
            </button>
          </div>
          <button type="button" className={`btn-sm lamp-loop ${loop?.active ? 'is-on' : ''}`} onClick={() => deck.toggleLoop()} disabled={!loop} aria-pressed={!!loop?.active}>
            {loop?.active ? 'Exit' : 'Reloop'}
          </button>
        </div>
        <div className="jumps" role="group" aria-label="Beat jump">
          <span className="jump-label">Jump</span>
          {[-16, -4, -1, 1, 4, 16].map((b) => (
            <button key={b} type="button" onClick={() => deck.beatJump(b)} disabled={!s.loaded} title={`Jump ${b > 0 ? 'forward' : 'back'} ${Math.abs(b)} beat${Math.abs(b) > 1 ? 's' : ''}`}>
              {b < 0 ? `‹${-b}` : `${b}›`}
            </button>
          ))}
          <span className="loop-read">{loop ? `${loop.active ? 'Looping' : 'Loop set'} ${loop.beats ? `${loop.beats} beats` : formatTime(loop.endSec - loop.startSec, true)}` : ''}</span>
        </div>
      </div>
    </div>
  );
}

export function DeckPanel({ id }: { id: DeckId }) {
  const [over, setOver] = useState(false);
  const playing = useApp((st) => st.decks[id].playing);
  const view = useApp((st) => st.settings.view);
  const style = { '--deck': DECK_COLOR[id] } as CSSProperties;
  return (
    <section className={`deck deck-${id} ${over ? 'is-drop' : ''} ${playing ? 'is-playing' : ''}`} style={style} aria-label={`Deck ${id}`} {...deckDropProps(id, setOver)}>
      <DeckHeader id={id} />
      <Overview deck={id} />
      {view === 'pro' ? (
        <>
          <div className="deck-main">
            <TempoColumn id={id} />
            <PitchSection id={id} />
          </div>
          <PerformanceRow id={id} />
          <Transport id={id} />
        </>
      ) : (
        <EssentialsDeck id={id} />
      )}
    </section>
  );
}

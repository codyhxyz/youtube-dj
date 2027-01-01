// The Essentials view: one deck is Play, Match, Original, pitch and speed; the mixer is volume and the
// crossfader. Everything else lives in the Pro view. A Pro setting that still changes the sound is
// named here with a Clear button, so nothing you can't see is ever shaping what you hear.
import type { CSSProperties } from 'react';
import type { DeckId } from '@shared/types';
import { leftovers } from '../state/leftovers';
import { camelotColor, camelotInk, keyName } from '../state/music';
import { services } from '../state/services';
import { useApp } from '../state/store';
import { Fader } from './controls/Fader';
import { clamp, linearScale, roundTo } from './controls/mapping';
import { formatBalance, formatBpm, formatPct, formatPercent01, formatSemis } from './format';
import { Meter } from './Meter';
import { PitchRibbon } from './PitchSection';
import { DECK_COLOR } from './theme';

const unit = linearScale(0, 1);
const bipolar = linearScale(-1, 1);

function Leftovers({ names, onClear }: { names: string[]; onClear: () => void }) {
  if (!names.length) return null;
  return (
    <div className="leftovers" role="status">
      <span>Still on from Pro: {names.join(', ')}</span>
      <button type="button" className="link" onClick={onClear}>
        Clear
      </button>
    </div>
  );
}

export function EssentialsDeck({ id }: { id: DeckId }) {
  const other: DeckId = id === 'A' ? 'B' : 'A';
  const s = useApp((st) => st.decks[id]);
  const o = useApp((st) => st.decks[other]);
  const channel = useApp((st) => st.mixer.channels[id]);
  const { engine } = services();
  const deck = engine.decks[id];
  const setPitch = (v: number) => deck.setPitchSemis(roundTo(clamp(v, -12, 12), 0.01));
  const key = s.effectiveKey;
  const moved = Math.abs(s.pitchSemis) >= 0.005 || Math.abs(s.tempoPct) >= 0.005;

  return (
    <div className="es">
      <div className="es-main">
        <button type="button" className={`btn-play es-play ${s.playing ? 'is-on' : ''}`} aria-pressed={s.playing} onClick={() => deck.togglePlay()} disabled={!s.loaded} aria-label={s.playing ? 'Pause' : 'Play'}>
          <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden>
            {s.playing ? <path d="M7 5 H10.5 V19 H7 Z M13.5 5 H17 V19 H13.5 Z" fill="currentColor" /> : <path d="M8 4.5 L19 12 L8 19.5 Z" fill="currentColor" />}
          </svg>
        </button>
        <div className="es-read">
          <div>
            <div className="pitch-caption">Pitch</div>
            <div className={`pitch-value ${Math.abs(s.pitchSemis) >= 0.005 ? 'is-shifted' : ''}`} aria-live="polite">
              {formatSemis(s.pitchSemis)}
              <small>st</small>
            </div>
          </div>
          <div className={`key-badge ${key ? '' : 'is-empty'}`} style={{ background: camelotColor(key?.camelot), color: camelotInk(key?.camelot) } as CSSProperties} title="The key you hear">
            <b>{key ? keyName(key) : '—'}</b>
            <span>{key?.camelot ?? 'No key'}</span>
          </div>
        </div>
        <div className="es-match">
          <button
            type="button"
            className="btn es-match-btn"
            disabled={!s.loaded || !o.loaded}
            onClick={() => {
              deck.syncTo(engine.decks[other]);
              deck.keySyncTo(engine.decks[other]);
            }}
            title={`Match the speed, beat and key of deck ${other}`}
          >
            Match {other}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!moved}
            onClick={() => {
              deck.setPitchSemis(0);
              deck.setTempoPct(0);
            }}
            title="Back to the song's own pitch and speed"
          >
            Original
          </button>
        </div>
      </div>
      <div className="es-pitch">
        <button type="button" className="btn es-step" onClick={() => setPitch(s.pitchSemis - 1)} title="Down one semitone" aria-label="Pitch down">
          −
        </button>
        <PitchRibbon deck={id} value={s.pitchSemis} onChange={setPitch} baseKey={s.analysis?.key ?? null} vinyl={s.effectiveSemis - s.pitchSemis} otherKey={o.effectiveKey?.camelot ?? null} otherDeck={other} />
        <button type="button" className="btn es-step" onClick={() => setPitch(s.pitchSemis + 1)} title="Up one semitone" aria-label="Pitch up">
          +
        </button>
      </div>
      <div className="es-speed">
        <span className="es-label">Speed</span>
        <Fader label={`Deck ${id} speed`} orientation="horizontal" value={s.tempoPct} scale={linearScale(-s.tempoRange, s.tempoRange)} defaultValue={0} onChange={(v) => deck.setTempoPct(v)} format={formatPct} step={s.tempoRange / 100} fineStep={0.01} precision={0.01} accent={DECK_COLOR[id]} marks={[0.5]} />
        <span className="es-bpm">
          <b>{formatBpm(s.effectiveBpm)}</b> BPM
        </span>
      </div>
      <Leftovers
        names={leftovers(s, channel)}
        onClear={() => {
          engine.mixer.setChannel(id, { trim: 0, eqHigh: 0, eqMid: 0, eqLow: 0, filter: 0 });
          if (s.loop?.active) deck.toggleLoop();
          if (!s.keyLock) deck.setKeyLock(true);
        }}
      />
    </div>
  );
}

function Volume({ id }: { id: DeckId }) {
  const fader = useApp((s) => s.mixer.channels[id].fader);
  const { engine } = services();
  return (
    <div className={`mx-ch mx-ch-${id}`} style={{ '--deck': DECK_COLOR[id] } as CSSProperties}>
      <div className="mx-fader">
        <Meter read={() => engine.decks[id].getLevel()} orientation="vertical" className="mx-vu" segments={20} />
        <Fader label={`Channel ${id} fader`} orientation="vertical" value={fader} scale={unit} defaultValue={0.8} onChange={(v) => engine.mixer.setChannel(id, { fader: v })} format={formatPercent01} step={0.05} fineStep={0.01} precision={0.001} accent={DECK_COLOR[id]} marks={[0, 0.25, 0.5, 0.75, 1]} className="ch-fader" />
      </div>
    </div>
  );
}

export function EssentialsMixer() {
  const crossfader = useApp((s) => s.mixer.crossfader);
  const master = useApp((s) => s.mixer.master);
  const { mixer } = services().engine;
  return (
    <section className="mixer" aria-label="Mixer">
      <div className="mx-grid">
        <Volume id="A" />
        <span className="es-label es-volume">Volume</span>
        <Volume id="B" />
      </div>
      <Leftovers names={master < 1 ? [`master at ${formatPercent01(master)}`] : []} onClear={() => mixer.setMaster(1)} />
      <div className="xf">
        <span className="xf-end" style={{ color: DECK_COLOR.A }}>
          A
        </span>
        <Fader label="Crossfader" orientation="horizontal" value={crossfader} scale={bipolar} defaultValue={0} onChange={(v) => mixer.setCrossfader(v)} format={(v) => formatBalance(v)} step={0.1} fineStep={0.02} precision={0.001} marks={[0.5]} className="xf-fader" accent="#e7e9f0" />
        <span className="xf-end" style={{ color: DECK_COLOR.B }}>
          B
        </span>
      </div>
    </section>
  );
}

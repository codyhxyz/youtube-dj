// Two-channel mixer: trim, 3-band isolator with kills, bipolar filter, PFL cue, faders with VU,
// crossfader with curve toggle, master, cue mix and cue volume.
import { useRef, type CSSProperties } from 'react';
import type { DeckId } from '@shared/types';
import type { ChannelParams } from '../audio/api';
import { updateSettings } from '../state/actions';
import { services } from '../state/services';
import { useApp } from '../state/store';
import { Fader } from './controls/Fader';
import { Knob } from './controls/Knob';
import { eqScale, linearScale } from './controls/mapping';
import { formatBalance, formatDb, formatFilter, formatPercent01 } from './format';
import { Meter } from './Meter';
import { DECK_COLOR } from './theme';

const trimScale = linearScale(-12, 12);
const eq = eqScale(6);
const bipolar = linearScale(-1, 1);
const unit = linearScale(0, 1);

type Band = 'eqHigh' | 'eqMid' | 'eqLow';
const BANDS: [Band, string][] = [
  ['eqHigh', 'Hi'],
  ['eqMid', 'Mid'],
  ['eqLow', 'Low'],
];

function EqRow({ id, band, label, ch }: { id: DeckId; band: Band; label: string; ch: ChannelParams }) {
  const { mixer } = services().engine;
  const before = useRef(0);
  const killed = ch[band] === -Infinity;
  return (
    <div className="mx-row">
      <Knob
        label={`${label} ${id}`}
        hideLabel
        value={ch[band]}
        scale={eq}
        defaultValue={0}
        onChange={(v) => mixer.setChannel(id, { [band]: v })}
        format={formatDb}
        step={1}
        fineStep={0.1}
        precision={0.1}
        bipolar
        accent={DECK_COLOR[id]}
      />
      <button
        type="button"
        className={`kill ${killed ? 'is-on' : ''}`}
        aria-pressed={killed}
        aria-label={`Kill ${label} ${id}`}
        onClick={() => {
          if (killed) mixer.setChannel(id, { [band]: before.current });
          else {
            before.current = ch[band];
            mixer.setChannel(id, { [band]: -Infinity });
          }
        }}
      >
        K
      </button>
    </div>
  );
}

function Channel({ id }: { id: DeckId }) {
  const ch = useApp((s) => s.mixer.channels[id]);
  const { engine } = services();
  const set = (patch: Partial<ChannelParams>) => engine.mixer.setChannel(id, patch);
  const style = { '--deck': DECK_COLOR[id] } as CSSProperties;
  return (
    <div className={`mx-ch mx-ch-${id}`} style={style}>
      <div className="mx-row">
        <Knob label={`Trim ${id}`} hideLabel value={ch.trim} scale={trimScale} defaultValue={0} onChange={(v) => set({ trim: v })} format={formatDb} step={0.5} fineStep={0.1} precision={0.1} bipolar size={30} accent="#c9cddc" />
      </div>
      {BANDS.map(([band, label]) => (
        <EqRow key={band} id={id} band={band} label={label} ch={ch} />
      ))}
      <div className="mx-row">
        <Knob label={`Filter ${id}`} hideLabel value={ch.filter} scale={bipolar} defaultValue={0} onChange={(v) => set({ filter: v })} format={formatFilter} step={0.05} fineStep={0.01} precision={0.01} bipolar accent="#56dcae" />
      </div>
      <button type="button" className={`pfl ${ch.cue ? 'is-on' : ''}`} aria-pressed={ch.cue} onClick={() => set({ cue: !ch.cue })} title={`Headphone cue for deck ${id}`}>
        <svg viewBox="0 0 20 16" width="16" height="13" aria-hidden>
          <path d="M3 10 V8 a7 7 0 0 1 14 0 v2" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <rect x="1.5" y="9" width="4" height="6" rx="1.2" fill="currentColor" />
          <rect x="14.5" y="9" width="4" height="6" rx="1.2" fill="currentColor" />
        </svg>
        Cue
      </button>
      <div className="mx-fader">
        <Meter read={() => engine.decks[id].getLevel()} orientation="vertical" className="mx-vu" segments={20} />
        <Fader label={`Channel ${id} fader`} orientation="vertical" value={ch.fader} scale={unit} defaultValue={0.8} onChange={(v) => set({ fader: v })} format={formatPercent01} step={0.05} fineStep={0.01} precision={0.001} accent={DECK_COLOR[id]} marks={[0, 0.25, 0.5, 0.75, 1]} className="ch-fader" />
      </div>
    </div>
  );
}

export function Mixer() {
  const m = useApp((s) => s.mixer);
  const { mixer } = services().engine;
  return (
    <section className="mixer" aria-label="Mixer">
      <div className="mx-grid">
        <Channel id="A" />
        <div className="mx-center">
          <span aria-hidden>Trim</span>
          <span aria-hidden>Hi</span>
          <span aria-hidden>Mid</span>
          <span aria-hidden>Low</span>
          <span aria-hidden>Filter</span>
          <div className="mx-masters">
            <Knob label="Master" value={m.master} scale={unit} defaultValue={0.8} onChange={(v) => mixer.setMaster(v)} format={formatPercent01} step={0.05} fineStep={0.01} precision={0.001} size={28} accent="#e7e9f0" />
            <Knob label="Cue mix" value={m.cueMix * 2 - 1} scale={bipolar} defaultValue={0} onChange={(v) => mixer.setCueMix((v + 1) / 2)} format={(v) => formatBalance(v, 'Cue', 'Master')} step={0.1} fineStep={0.02} precision={0.01} bipolar size={28} accent="#e7e9f0" />
            <Knob label="Cue vol" value={m.cueVolume} scale={unit} defaultValue={0.7} onChange={(v) => mixer.setCueVolume(v)} format={formatPercent01} step={0.05} fineStep={0.01} precision={0.001} size={28} accent="#e7e9f0" />
          </div>
        </div>
        <Channel id="B" />
      </div>
      <div className="mx-bottom">
        <div className="xf">
          <span className="xf-end" style={{ color: DECK_COLOR.A }}>
            A
          </span>
          <Fader label="Crossfader" orientation="horizontal" value={m.crossfader} scale={bipolar} defaultValue={0} onChange={(v) => mixer.setCrossfader(v)} format={(v) => formatBalance(v)} step={0.1} fineStep={0.02} precision={0.001} marks={[0.5]} className="xf-fader" accent="#e7e9f0" />
          <span className="xf-end" style={{ color: DECK_COLOR.B }}>
            B
          </span>
          <button
            type="button"
            className="btn-sm xf-curve"
            title="Crossfader curve: smooth (constant power) or sharp cut"
            onClick={() => {
              const curve = m.curve === 'smooth' ? 'cut' : 'smooth';
              mixer.setCurve(curve);
              void updateSettings({ crossfaderCurve: curve });
            }}
          >
            <svg viewBox="0 0 24 12" width="24" height="12" aria-hidden>
              {m.curve === 'smooth' ? <path d="M1 11 Q6 1 12 1 Q18 1 23 11" fill="none" stroke="currentColor" strokeWidth="1.6" /> : <path d="M1 11 L3 1 L21 1 L23 11" fill="none" stroke="currentColor" strokeWidth="1.6" />}
            </svg>
            {m.curve === 'smooth' ? 'Smooth' : 'Cut'}
          </button>
        </div>
      </div>
    </section>
  );
}

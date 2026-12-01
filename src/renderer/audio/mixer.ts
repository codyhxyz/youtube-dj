// Mixer graph (spec §5.1). Per deck:
//   input(trim) → isolator EQ → LPF → HPF ─┬→ channel fader → crossfader gain → master bus
//                                         └→ cue send (PFL, pre-fader) → cue bus
// Master: bus → master gain → limiter → make-up compensation → masterAnalyser → destination
//                                                                 ├→ recorder stream
//                                                                 └→ cue-mix master send
// Headphones: (cue bus · cos + master · sin) → cue volume → MediaStream → <audio>.setSinkId(cue device)
import type { DeckId } from '@shared/types';
import type { ChannelParams, Mixer, MixerState } from './api';
import { compressorMakeupGain, crossfaderGains, cueMixGains, dbToGain, faderGain, filterCutoffs } from './curves';

/**
 * Every parameter change ramps with setTargetAtTime. τ = 4 ms reaches 99 % in ~18 ms (≤ 20 ms, spec
 * §5.1); a final setValueAtTime pins the exact value afterwards (the residual step is e^-10 of the
 * change, far below audibility), so idle filters sit exactly at their identity cutoffs.
 */
export const RAMP_TAU = 0.004;

export function rampTo(param: AudioParam, value: number, ctx: BaseAudioContext, tau = RAMP_TAU): void {
  const t = ctx.currentTime;
  param.cancelScheduledValues(t);
  param.setTargetAtTime(value, t, tau);
  param.setValueAtTime(value, t + tau * 10);
}

/** Butterworth Q for BiquadFilterNode lowpass/highpass, whose Q is in dB (Web Audio spec). */
const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);
export const XOVER_LOW_HZ = 250;
export const XOVER_HIGH_HZ = 2500;
/** Mild resonance for the DJ filter (lowpass/highpass Q in dB ≈ peak height at cutoff). */
const FILTER_RESONANCE_DB = 3;

/**
 * DJ isolator: 4th-order Linkwitz-Riley 3-way split, each band with its own gain, summed.
 *   low  = AP(2.5k) · LR4-LP(250)            (allpass keeps the low band in phase with mid+high)
 *   mid  = LR4-LP(2.5k) · LR4-HP(250)
 *   high = LR4-HP(2.5k) · LR4-HP(250)
 * mid + high = AP(2.5k)·HP(250), so the sum is AP(2.5k)·(LP(250) + HP(250)) = AP(2.5k)·AP(250):
 * magnitude-flat at every frequency with all bands at 0 dB. A band at −∞ dB is a full kill.
 */
export class Isolator {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly low: GainNode;
  readonly mid: GainNode;
  readonly high: GainNode;

  constructor(ctx: BaseAudioContext) {
    const bq = (type: BiquadFilterType, frequency: number, Q: number) => new BiquadFilterNode(ctx, { type, frequency, Q });
    const chain = (first: AudioNode, ...rest: AudioNode[]) => {
      let n = first;
      for (const r of rest) n = n.connect(r);
      return n;
    };
    this.input = new GainNode(ctx);
    this.output = new GainNode(ctx);
    this.low = new GainNode(ctx);
    this.mid = new GainNode(ctx);
    this.high = new GainNode(ctx);

    chain(this.input, bq('lowpass', XOVER_LOW_HZ, BUTTERWORTH_Q_DB), bq('lowpass', XOVER_LOW_HZ, BUTTERWORTH_Q_DB), bq('allpass', XOVER_HIGH_HZ, Math.SQRT1_2), this.low, this.output);
    const upper = chain(this.input, bq('highpass', XOVER_LOW_HZ, BUTTERWORTH_Q_DB), bq('highpass', XOVER_LOW_HZ, BUTTERWORTH_Q_DB));
    chain(upper, bq('lowpass', XOVER_HIGH_HZ, BUTTERWORTH_Q_DB), bq('lowpass', XOVER_HIGH_HZ, BUTTERWORTH_Q_DB), this.mid, this.output);
    chain(upper, bq('highpass', XOVER_HIGH_HZ, BUTTERWORTH_Q_DB), bq('highpass', XOVER_HIGH_HZ, BUTTERWORTH_Q_DB), this.high, this.output);
  }
}

/** One mixer channel. `input` is where the deck's stretch node connects. */
export class ChannelStrip {
  readonly input: GainNode; // trim
  readonly eq: Isolator;
  readonly lowpass: BiquadFilterNode;
  readonly highpass: BiquadFilterNode;
  readonly fader: GainNode;
  readonly xfader: GainNode;
  readonly cueSend: GainNode;
  private readonly meter: AnalyserNode;
  private readonly meterBuf: Float32Array<ArrayBuffer>;

  constructor(private ctx: BaseAudioContext, masterBus: AudioNode, cueBus: AudioNode) {
    const nyquist = ctx.sampleRate / 2;
    this.input = new GainNode(ctx);
    this.eq = new Isolator(ctx);
    this.lowpass = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: nyquist, Q: FILTER_RESONANCE_DB });
    this.highpass = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 0, Q: FILTER_RESONANCE_DB });
    this.fader = new GainNode(ctx);
    this.xfader = new GainNode(ctx);
    this.cueSend = new GainNode(ctx, { gain: 0 });
    this.meter = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
    this.meterBuf = new Float32Array(this.meter.fftSize);

    this.input.connect(this.eq.input);
    this.eq.output.connect(this.lowpass).connect(this.highpass);
    this.highpass.connect(this.fader).connect(this.xfader).connect(masterBus);
    this.highpass.connect(this.cueSend).connect(cueBus);
    this.fader.connect(this.meter);
  }

  apply(p: ChannelParams, xfaderGain: number): void {
    const c = this.ctx;
    rampTo(this.input.gain, dbToGain(p.trim), c);
    rampTo(this.eq.low.gain, dbToGain(p.eqLow), c);
    rampTo(this.eq.mid.gain, dbToGain(p.eqMid), c);
    rampTo(this.eq.high.gain, dbToGain(p.eqHigh), c);
    const f = filterCutoffs(p.filter, c.sampleRate / 2);
    rampTo(this.lowpass.frequency, f.lowpassHz, c);
    rampTo(this.highpass.frequency, f.highpassHz, c);
    rampTo(this.fader.gain, faderGain(p.fader), c);
    rampTo(this.xfader.gain, xfaderGain, c);
    rampTo(this.cueSend.gain, p.cue ? 1 : 0, c);
  }

  /** Post-fader peak, 0..1. */
  peak(): number {
    this.meter.getFloatTimeDomainData(this.meterBuf);
    let m = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const v = Math.abs(this.meterBuf[i]);
      if (v > m) m = v;
    }
    return m;
  }
}

export const LIMITER_THRESHOLD_DB = -1;
export const LIMITER_RATIO = 20;

const defaultChannel = (): ChannelParams => ({ trim: 0, eqHigh: 0, eqMid: 0, eqLow: 0, filter: 0, fader: 1, cue: false });

export class MixerImpl implements Mixer {
  readonly masterBus: GainNode;
  readonly masterGain: GainNode;
  readonly limiter: DynamicsCompressorNode;
  readonly masterAnalyser: AnalyserNode;
  readonly recordStream: MediaStreamAudioDestinationNode;
  readonly cueStream: MediaStreamAudioDestinationNode;
  readonly strips: Record<DeckId, ChannelStrip>;
  private readonly preLimiter: AnalyserNode;
  private readonly preLimiterBuf: Float32Array<ArrayBuffer>;
  private readonly cueBusGain: GainNode;
  private readonly cueMasterGain: GainNode;
  private readonly cueVolume: GainNode;
  private state: MixerState;
  private listeners = new Set<(s: MixerState) => void>();

  constructor(private ctx: AudioContext) {
    this.masterBus = new GainNode(ctx);
    this.masterGain = new GainNode(ctx);
    this.limiter = new DynamicsCompressorNode(ctx, {
      threshold: LIMITER_THRESHOLD_DB,
      knee: 0,
      ratio: LIMITER_RATIO,
      attack: 0.001,
      release: 0.15,
    });
    const makeup = new GainNode(ctx, { gain: 1 / compressorMakeupGain(LIMITER_THRESHOLD_DB, LIMITER_RATIO) });
    this.preLimiter = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
    this.preLimiterBuf = new Float32Array(this.preLimiter.fftSize);
    // Large FFT so tests can resolve frequency to well under a Hz (with peak interpolation).
    this.masterAnalyser = new AnalyserNode(ctx, { fftSize: 32768, smoothingTimeConstant: 0 });
    this.recordStream = new MediaStreamAudioDestinationNode(ctx, { channelCount: 2 });
    this.cueStream = new MediaStreamAudioDestinationNode(ctx, { channelCount: 2 });

    this.masterBus.connect(this.masterGain);
    this.masterGain.connect(this.preLimiter);
    this.masterGain.connect(this.limiter).connect(makeup).connect(this.masterAnalyser);
    this.masterAnalyser.connect(ctx.destination);
    this.masterAnalyser.connect(this.recordStream);

    const cueBus = new GainNode(ctx);
    this.cueBusGain = new GainNode(ctx);
    this.cueMasterGain = new GainNode(ctx);
    this.cueVolume = new GainNode(ctx);
    cueBus.connect(this.cueBusGain).connect(this.cueVolume);
    this.masterAnalyser.connect(this.cueMasterGain).connect(this.cueVolume);
    this.cueVolume.connect(this.cueStream);

    this.strips = { A: new ChannelStrip(ctx, this.masterBus, cueBus), B: new ChannelStrip(ctx, this.masterBus, cueBus) };
    this.state = { channels: { A: defaultChannel(), B: defaultChannel() }, crossfader: 0, curve: 'smooth', master: 1, cueMix: 0.5, cueVolume: 0.8 };
    this.applyAll();
  }

  private applyAll(): void {
    const s = this.state;
    const x = crossfaderGains(s.crossfader, s.curve);
    this.strips.A.apply(s.channels.A, x.a);
    this.strips.B.apply(s.channels.B, x.b);
    rampTo(this.masterGain.gain, faderGain(s.master), this.ctx);
    const cm = cueMixGains(s.cueMix);
    rampTo(this.cueBusGain.gain, cm.cue, this.ctx);
    rampTo(this.cueMasterGain.gain, cm.master, this.ctx);
    rampTo(this.cueVolume.gain, faderGain(s.cueVolume), this.ctx);
  }

  private update(next: MixerState): void {
    this.state = next;
    this.applyAll();
    for (const l of this.listeners) l(next);
  }

  setChannel(deck: DeckId, patch: Partial<ChannelParams>): void {
    const ch = { ...this.state.channels[deck], ...patch };
    if (!(ch.trim >= -12 && ch.trim <= 12)) throw new RangeError(`trim ${ch.trim} dB is outside -12..12`);
    for (const k of ['eqLow', 'eqMid', 'eqHigh'] as const) {
      if (!(ch[k] === -Infinity || (ch[k] <= 6 && Number.isFinite(ch[k])))) throw new RangeError(`${k} ${ch[k]} dB is outside -Infinity..+6`);
    }
    if (!(ch.filter >= -1 && ch.filter <= 1)) throw new RangeError(`filter ${ch.filter} is outside -1..1`);
    if (!(ch.fader >= 0 && ch.fader <= 1)) throw new RangeError(`fader ${ch.fader} is outside 0..1`);
    this.update({ ...this.state, channels: { ...this.state.channels, [deck]: ch } });
  }
  setCrossfader(x: number): void {
    if (!(x >= -1 && x <= 1)) throw new RangeError(`crossfader ${x} is outside -1..1`);
    this.update({ ...this.state, crossfader: x });
  }
  setCurve(curve: MixerState['curve']): void {
    this.update({ ...this.state, curve });
  }
  setMaster(v: number): void {
    if (!(v >= 0 && v <= 1)) throw new RangeError(`master ${v} is outside 0..1`);
    this.update({ ...this.state, master: v });
  }
  setCueMix(v: number): void {
    if (!(v >= 0 && v <= 1)) throw new RangeError(`cueMix ${v} is outside 0..1`);
    this.update({ ...this.state, cueMix: v });
  }
  setCueVolume(v: number): void {
    if (!(v >= 0 && v <= 1)) throw new RangeError(`cueVolume ${v} is outside 0..1`);
    this.update({ ...this.state, cueVolume: v });
  }
  getState(): MixerState {
    return this.state;
  }
  subscribe(cb: (s: MixerState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  getMasterLevel(): { peak: number; limiting: boolean } {
    this.preLimiter.getFloatTimeDomainData(this.preLimiterBuf);
    let m = 0;
    for (let i = 0; i < this.preLimiterBuf.length; i++) {
      const v = Math.abs(this.preLimiterBuf[i]);
      if (v > m) m = v;
    }
    return { peak: m, limiting: this.limiter.reduction < -0.5 };
  }
}

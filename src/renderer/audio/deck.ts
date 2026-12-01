// One deck: a Signalsmith Stretch node in buffer mode, driven entirely through schedule().
// See spec §5.2 for the behaviour and timemap.ts for how the playhead is derived.
import type { SignalsmithStretchNode } from 'signalsmith-stretch';
import type { DeckId, HotCue, TempoRange, TrackAnalysis } from '@shared/types';
import type { Deck, DeckState, LoopState } from './api';
import { beatPeriod, nearestBeat, phaseAlignOffset, quantize, syncRate, type Grid } from './beatgrid';
import { effectiveSemis, keySyncShift, transposeKey } from './keys';
import { beatLoopRegion, foldIntoLoop, MAX_LOOP_BEATS, MIN_LOOP_BEATS, resizeLoop, snapLoopPoint } from './loops';
import type { ChannelStrip } from './mixer';
import { TimeMap, type Segment } from './timemap';

export const NUDGE = 0.04;
const TEMPO_RANGES: TempoRange[] = [8, 16, 50];
/** Playhead within this distance of the cue point counts as "at the cue point" (CDJ preview). */
const AT_CUE_EPS = 0.002;

export interface DeckDeps {
  ctx: AudioContext;
  node: SignalsmithStretchNode;
  strip: ChannelStrip;
  /** Stretcher output latency (s) at transposition 0; it scales by 1/k with the resampling ratio k. */
  outputLatency: () => number;
  /** Extra scheduling margin (s) on top of the output latency (see LEAD_MARGIN). */
  leadMargin: () => number;
  /** Context time of the audio currently leaving the speakers (smooth, monotonic). */
  heardTime: () => number;
  emitError: (message: string) => void;
}

export class DeckImpl implements Deck {
  private s: DeckState;
  private map: TimeMap;
  private nudgeDir: -1 | 0 | 1 = 0;
  private bendMul = 1;
  private loopInPending: number | null = null;
  private previewing = false;
  private listeners = new Set<(s: DeckState) => void>();
  private loadChain: Promise<void> = Promise.resolve();
  /** The latest scheduled jump (seek/cue/loop move), until it has become audible. */
  private pendingJump: { output: number; input: number } | null = null;
  private endTimer: ReturnType<typeof setInterval>;

  constructor(readonly id: DeckId, private d: DeckDeps) {
    this.s = {
      id,
      trackId: null,
      loaded: false,
      playing: false,
      durationSec: 0,
      tempoPct: 0,
      tempoRange: 8,
      rate: 1,
      pitchSemis: 0,
      keyLock: true,
      effectiveSemis: 0,
      analysis: null,
      effectiveBpm: null,
      effectiveKey: null,
      cuePointSec: 0,
      hotCues: [],
      loop: null,
      quantize: true,
    };
    this.map = new TimeMap(this.segment(d.ctx.currentTime, 0, false));
    // Stop at the end of the track (the node would otherwise keep "playing" silence past the buffer).
    this.endTimer = setInterval(() => this.checkEnd(), 50);
  }

  dispose(): void {
    clearInterval(this.endTimer);
  }

  // ---------- scheduling ----------

  /**
   * Seconds from scheduling a position change to hearing it. The worklet transposes by resampling
   * the stretcher's output by k = 2^(semitones/12), so its output latency (in real time) is
   * outputLatency/k for the transposition currently in force.
   */
  private lead(): number {
    return this.d.outputLatency() * Math.pow(2, -this.map.last().semitones / 12) + this.d.leadMargin();
  }

  private rate(): number {
    return (1 + this.s.tempoPct / 100) * (1 + NUDGE * this.nudgeDir) * this.bendMul;
  }

  private nodeLoop(): { loopStart: number; loopEnd: number } {
    const l = this.s.loop;
    return l?.active ? { loopStart: l.startSec, loopEnd: l.endSec } : { loopStart: 0, loopEnd: 0 };
  }

  private segment(output: number, input: number, active: boolean): Segment {
    return {
      output,
      input,
      active,
      rate: this.rate(),
      semitones: effectiveSemis(this.s.pitchSemis, this.s.keyLock, this.rate()),
      ...this.nodeLoop(),
    };
  }

  /**
   * Push the deck's current parameters to the node.
   *
   * Timing: the node renders input for context time t+outputLatency at render time t, so a change
   * scheduled at T is heard exactly at T as long as it reaches the worklet before T−outputLatency.
   * - Position changes (seek/cue/loop jumps) and play/pause are scheduled at now + lead
   *   (lead = output latency + a margin for message transit). They are then heard exactly when the
   *   time map says, with no input skipped — a hot cue on a kick keeps its transient — and the
   *   playhead stays sample-consistent with the audio.
   * - Rate/pitch/loop-boundary changes that don't move the playhead go in at once (output = now, or
   *   onto a still-pending segment so it isn't lost). The node picks the new pitch up on its next
   *   render quantum; the audible delay is the STFT's own latency (see STRETCH_CONFIG).
   * The worklet's schedule() discards segments that haven't started yet; we compute the new segment
   * from the full intended map first, so a pending seek/play is carried into it, never dropped.
   */
  private apply(opts: { jumpTo?: number; active?: boolean } = {}): void {
    const ctx = this.d.ctx;
    const now = ctx.currentTime;
    const last = this.map.last();
    const active = opts.active ?? last.active;
    const { loopStart, loopEnd } = this.nodeLoop();
    let timed = opts.jumpTo !== undefined || active !== last.active;
    let T = timed ? now + this.lead() : (this.map.pending(now)?.output ?? now);
    let input = opts.jumpTo ?? this.map.positionAt(T);
    let folded = foldIntoLoop(input, loopStart, loopEnd);
    if (!timed && folded !== input) {
      // A loop change that moves the playhead (e.g. halving while in the second half) is a jump.
      timed = true;
      T = now + this.lead();
      input = this.map.positionAt(T);
      folded = foldIntoLoop(input, loopStart, loopEnd);
    }
    const seg = this.segment(T, folded, active);
    this.map.push(seg, now);
    if (opts.jumpTo !== undefined || folded !== input) this.pendingJump = { output: T, input: folded };
    void this.d.node.schedule({
      output: seg.output,
      input: seg.input,
      rate: seg.rate,
      semitones: seg.semitones,
      active: seg.active,
      loopStart: seg.loopStart,
      loopEnd: seg.loopEnd,
    });
  }

  /** Track position at context time t according to the node's time map. */
  positionAtContextTime(t: number): number {
    return this.map.positionAt(t);
  }

  private clampPos(t: number): number {
    return Math.min(Math.max(0, t), this.s.durationSec);
  }

  private checkEnd(): void {
    if (!this.s.loaded || !this.s.playing) return;
    const now = this.d.ctx.currentTime;
    const seg = this.map.segmentAt(now);
    if (seg.active && seg.loopEnd > seg.loopStart) return;
    if (this.map.positionAt(now) >= this.s.durationSec) {
      this.previewing = false;
      this.apply({ active: false, jumpTo: this.s.durationSec });
      this.emit({ playing: false });
    }
  }

  // ---------- state ----------

  private grid(): Grid | null {
    const a = this.s.analysis;
    return a?.bpm && a.firstBeatSec !== null && a.firstBeatSec !== undefined ? { bpm: a.bpm, firstBeatSec: a.firstBeatSec } : null;
  }

  private emit(patch: Partial<DeckState> = {}): void {
    const s = { ...this.s, ...patch };
    const rate = (1 + s.tempoPct / 100) * (1 + NUDGE * this.nudgeDir) * this.bendMul;
    s.rate = rate;
    s.effectiveSemis = effectiveSemis(s.pitchSemis, s.keyLock, rate);
    s.effectiveBpm = s.analysis?.bpm ? s.analysis.bpm * rate : null;
    s.effectiveKey = s.analysis?.key ? transposeKey(s.analysis.key, s.effectiveSemis) : null;
    this.s = s;
    for (const l of this.listeners) l(s);
  }

  getState(): DeckState {
    return this.s;
  }

  subscribe(cb: (s: DeckState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  getLevel(): number {
    return this.d.strip.peak();
  }

  // ---------- loading ----------

  load(trackId: string, buffer: AudioBuffer, opts: { analysis: TrackAnalysis | null; hotCues: HotCue[]; cuePointSec: number }): Promise<void> {
    // Loads are serialised so two quick loads can't interleave their buffer swaps.
    const run = this.loadChain.then(() => this.doLoad(trackId, buffer, opts));
    this.loadChain = run.catch(() => undefined);
    return run;
  }

  private async doLoad(trackId: string, buffer: AudioBuffer, opts: { analysis: TrackAnalysis | null; hotCues: HotCue[]; cuePointSec: number }): Promise<void> {
    const ctx = this.d.ctx;
    if (buffer.sampleRate !== ctx.sampleRate) {
      throw new Error(`Deck ${this.id}: buffer is ${buffer.sampleRate} Hz but the AudioContext runs at ${ctx.sampleRate} Hz; decode it with engine.decode()`);
    }
    if (buffer.numberOfChannels < 1 || buffer.length === 0) throw new Error(`Deck ${this.id}: buffer is empty`);
    this.previewing = false;
    this.loopInPending = null;
    // Stop now (not at now+lead): the old track's buffers are about to go away.
    this.s = { ...this.s, playing: false, loop: null };
    this.map = new TimeMap(this.segment(ctx.currentTime, 0, false));
    this.pendingJump = null;
    void this.d.node.schedule({ output: ctx.currentTime, input: 0, active: false, loopStart: 0, loopEnd: 0 });
    this.emit({ loaded: false, trackId: null });

    await this.d.node.dropBuffers();
    // Copies (the AudioBuffer stays usable for analysis/waveforms); transferred, not cloned, to the worklet.
    const left = new Float32Array(buffer.length);
    buffer.copyFromChannel(left, 0);
    const right = new Float32Array(buffer.length);
    buffer.copyFromChannel(right, buffer.numberOfChannels > 1 ? 1 : 0);
    const end = await this.d.node.addBuffers([left, right], [left.buffer, right.buffer]);
    if (Math.abs(end - buffer.duration) > 1 / ctx.sampleRate) {
      throw new Error(`Deck ${this.id}: stretch node holds ${end}s of audio, expected ${buffer.duration}s`);
    }
    const cue = Math.min(Math.max(0, opts.cuePointSec), buffer.duration);
    this.s = { ...this.s, durationSec: buffer.duration };
    this.apply({ jumpTo: cue, active: false });
    this.emit({
      trackId,
      loaded: true,
      playing: false,
      durationSec: buffer.duration,
      analysis: opts.analysis,
      hotCues: [...opts.hotCues].sort((a, b) => a.index - b.index),
      cuePointSec: cue,
      loop: null,
    });
  }

  setAnalysis(analysis: TrackAnalysis): void {
    this.emit({ analysis });
  }

  unload(): void {
    const ctx = this.d.ctx;
    this.previewing = false;
    this.loopInPending = null;
    this.map = new TimeMap(this.segment(ctx.currentTime, 0, false));
    void this.d.node.schedule({ output: ctx.currentTime, input: 0, active: false, loopStart: 0, loopEnd: 0 });
    void this.d.node.dropBuffers();
    this.emit({ trackId: null, loaded: false, playing: false, durationSec: 0, analysis: null, hotCues: [], cuePointSec: 0, loop: null });
  }

  // ---------- transport ----------

  private ensureRunning(): void {
    const ctx = this.d.ctx;
    if (ctx.state !== 'running') {
      ctx.resume().catch((e: unknown) => this.d.emitError(`Audio output could not start: ${e instanceof Error ? e.message : String(e)}`));
    }
  }

  play(): void {
    if (!this.s.loaded) return;
    // Pressing PLAY while holding CUE keeps playing after CUE is released (CDJ behaviour).
    this.previewing = false;
    if (this.s.playing) return;
    // At the very end there is nothing left to play; PLAY does nothing until you seek or cue.
    if (this.positionAtContextTime(this.d.ctx.currentTime) >= this.s.durationSec) return;
    this.ensureRunning();
    this.apply({ active: true });
    this.emit({ playing: true });
  }

  pause(): void {
    if (!this.s.playing) return;
    this.previewing = false;
    this.apply({ active: false });
    this.emit({ playing: false });
  }

  togglePlay(): void {
    if (this.s.playing) this.pause();
    else this.play();
  }

  seek(sec: number): void {
    if (!this.s.loaded) return;
    const t = this.clampPos(sec);
    this.exitLoopIfOutside(t);
    this.apply({ jumpTo: t });
    this.emit();
  }

  /**
   * Smooth playhead: the node's time map evaluated at the context time currently being heard
   * (AudioContext output timestamp, interpolated with performance.now()). Matches the audio,
   * including the stretch latency and the device output latency.
   */
  getPosition(): number {
    if (!this.s.loaded) return 0;
    const th = this.d.heardTime();
    const last = this.map.last();
    // Paused → paused jump (seek/cue while stopped): nothing is audible, show the target at once.
    if (!last.active && !this.map.segmentAt(th).active) return this.clampPos(last.input);
    return this.clampPos(this.map.positionAt(th));
  }

  /**
   * The playhead that user actions (set cue / hot cue / loop in-out / beat loop) refer to: what is
   * heard, except right after a jump that isn't audible yet, where the old audio still coming out
   * would be misleading — then it's the jump target.
   */
  private actionPosition(): number {
    const j = this.pendingJump;
    if (j && this.d.heardTime() < j.output) return this.clampPos(j.input);
    this.pendingJump = null;
    return this.getPosition();
  }

  private exitLoopIfOutside(t: number): void {
    const l = this.s.loop;
    if (l?.active && (t < l.startSec || t >= l.endSec)) this.s = { ...this.s, loop: { ...l, active: false } };
  }

  // ---------- cue / hot cues ----------

  cueDown(): void {
    if (!this.s.loaded) return;
    if (this.s.playing && !this.previewing) {
      // Playing: back to the cue point and stop.
      this.exitLoopIfOutside(this.s.cuePointSec);
      this.apply({ active: false, jumpTo: this.s.cuePointSec });
      this.emit({ playing: false });
      return;
    }
    if (this.s.playing) return; // already previewing
    const pos = this.actionPosition();
    if (Math.abs(pos - this.s.cuePointSec) <= AT_CUE_EPS) {
      // Paused at the cue point: preview while held.
      this.ensureRunning();
      this.previewing = true;
      this.apply({ active: true, jumpTo: this.s.cuePointSec });
      this.emit({ playing: true });
      return;
    }
    // Paused elsewhere: set the cue point here (snapped when quantize is on).
    const cue = this.clampPos(quantize(pos, this.grid(), this.s.quantize));
    this.apply({ jumpTo: cue });
    this.emit({ cuePointSec: cue });
  }

  cueUp(): void {
    if (!this.previewing) return;
    this.previewing = false;
    this.apply({ active: false, jumpTo: this.s.cuePointSec });
    this.emit({ playing: false });
  }

  setCuePoint(sec: number): void {
    this.emit({ cuePointSec: this.clampPos(sec) });
  }

  hotCue(index: number): void {
    if (!this.s.loaded) return;
    if (!Number.isInteger(index) || index < 0 || index > 7) throw new RangeError(`Hot cue index ${index} is outside 0..7`);
    const existing = this.s.hotCues.find((h) => h.index === index);
    if (!existing) {
      const t = this.clampPos(quantize(this.actionPosition(), this.grid(), this.s.quantize));
      const hotCues = [...this.s.hotCues, { index, timeSec: t }].sort((a, b) => a.index - b.index);
      this.emit({ hotCues });
      return;
    }
    let target = existing.timeSec;
    const g = this.grid();
    if (this.s.playing && this.s.quantize && g) {
      // Quantized jump while playing: keep the current offset from the beat so the mix stays in phase.
      const pos = this.positionAtContextTime(this.d.ctx.currentTime + this.lead());
      target += pos - nearestBeat(pos, g);
    }
    target = this.clampPos(target);
    this.exitLoopIfOutside(target);
    this.apply({ jumpTo: target });
    this.emit();
  }

  deleteHotCue(index: number): void {
    this.emit({ hotCues: this.s.hotCues.filter((h) => h.index !== index) });
  }

  // ---------- loops ----------

  private setLoop(loop: LoopState | null, jumpTo?: number): void {
    this.s = { ...this.s, loop };
    this.apply(jumpTo === undefined ? {} : { jumpTo });
    this.emit();
  }

  beatLoop(beats: number): void {
    if (!this.s.loaded) return;
    if (!(beats >= MIN_LOOP_BEATS && beats <= MAX_LOOP_BEATS)) throw new RangeError(`Beat loop of ${beats} beats is outside ${MIN_LOOP_BEATS}..${MAX_LOOP_BEATS}`);
    const g = this.grid();
    if (!g) {
      this.d.emitError('Beat loops need a beatgrid (BPM not detected yet)');
      return;
    }
    const cur = this.s.loop;
    if (cur?.active && cur.beats === beats) {
      this.setLoop({ ...cur, active: false });
      return;
    }
    const len = beats * beatPeriod(g.bpm);
    const region = cur?.active
      ? { startSec: cur.startSec, endSec: cur.startSec + len }
      : beatLoopRegion(this.actionPosition(), g, beats, this.s.quantize);
    this.setLoop({ ...region, active: true, beats });
  }

  loopIn(): void {
    if (!this.s.loaded) return;
    this.loopInPending = this.clampPos(snapLoopPoint(this.actionPosition(), this.grid(), this.s.quantize));
  }

  loopOut(): void {
    if (!this.s.loaded) return;
    const out = this.clampPos(snapLoopPoint(this.actionPosition(), this.grid(), this.s.quantize));
    const start = this.loopInPending ?? this.s.loop?.startSec ?? null;
    if (start === null) {
      this.d.emitError('Set LOOP IN before LOOP OUT');
      return;
    }
    if (out <= start + 0.005) {
      this.d.emitError('LOOP OUT must be after LOOP IN');
      return;
    }
    this.loopInPending = null;
    this.setLoop({ startSec: start, endSec: out, active: true, beats: null });
  }

  toggleLoop(): void {
    const l = this.s.loop;
    if (!l) {
      this.d.emitError('No loop to re-enable');
      return;
    }
    if (l.active) this.setLoop({ ...l, active: false });
    else this.setLoop({ ...l, active: true }, l.startSec); // RELOOP jumps to the loop start
  }

  private resize(factor: number): void {
    const l = this.s.loop;
    if (!l) return;
    const beats = l.beats === null ? null : l.beats * factor;
    if (beats !== null && (beats < MIN_LOOP_BEATS || beats > MAX_LOOP_BEATS)) return;
    const r = resizeLoop(l, factor);
    if (r.endSec - r.startSec < 0.005) return;
    this.setLoop({ ...l, ...r, beats });
  }

  loopHalve(): void {
    this.resize(0.5);
  }

  loopDouble(): void {
    this.resize(2);
  }

  beatJump(beats: number): void {
    if (!this.s.loaded) return;
    const g = this.grid();
    if (!g) {
      this.d.emitError('Beat jump needs a beatgrid (BPM not detected yet)');
      return;
    }
    const delta = beats * beatPeriod(g.bpm);
    const at = this.positionAtContextTime(this.d.ctx.currentTime + this.lead());
    const l = this.s.loop;
    if (l?.active) this.s = { ...this.s, loop: { ...l, startSec: l.startSec + delta, endSec: l.endSec + delta } };
    this.apply({ jumpTo: this.clampPos(at + delta) });
    this.emit();
  }

  // ---------- tempo / pitch ----------

  setTempoPct(pct: number): void {
    const r = this.s.tempoRange;
    this.s = { ...this.s, tempoPct: Math.min(r, Math.max(-r, pct)) };
    this.apply();
    this.emit();
  }

  setTempoRange(range: TempoRange): void {
    if (!TEMPO_RANGES.includes(range)) throw new RangeError(`Tempo range ${range} is not one of ${TEMPO_RANGES.join('/')}`);
    this.s = { ...this.s, tempoRange: range, tempoPct: Math.min(range, Math.max(-range, this.s.tempoPct)) };
    this.apply();
    this.emit();
  }

  setPitchSemis(semis: number): void {
    if (!Number.isFinite(semis)) throw new RangeError(`Pitch ${semis} is not a number`);
    this.s = { ...this.s, pitchSemis: Math.round(Math.min(12, Math.max(-12, semis)) * 100) / 100 };
    this.apply();
    this.emit();
  }

  setKeyLock(on: boolean): void {
    this.s = { ...this.s, keyLock: on };
    this.apply();
    this.emit();
  }

  setQuantize(on: boolean): void {
    this.emit({ quantize: on });
  }

  nudge(dir: -1 | 0 | 1): void {
    if (this.nudgeDir === dir) return;
    this.nudgeDir = dir;
    this.apply();
    this.emit();
  }

  bend(multiplier: number): void {
    if (!(multiplier >= 0.25 && multiplier <= 4)) throw new RangeError(`Bend multiplier ${multiplier} is outside 0.25..4`);
    if (this.bendMul === multiplier) return;
    this.bendMul = multiplier;
    this.apply();
    this.emit();
  }

  // ---------- sync ----------

  syncTo(other: Deck): void {
    if (!(other instanceof DeckImpl)) throw new TypeError('syncTo needs a deck from the same engine');
    const mine = this.grid();
    const theirs = other.grid();
    if (!this.s.loaded || !other.s.loaded || !mine || !theirs) {
      this.d.emitError('Sync needs a beatgrid on both decks');
      return;
    }
    const otherRate = 1 + other.s.tempoPct / 100;
    const { rate, multiplier } = syncRate(mine.bpm, theirs.bpm * otherRate);
    const pct = (rate - 1) * 100;
    const range = TEMPO_RANGES.find((r) => Math.abs(pct) <= r + 1e-9);
    if (range === undefined) {
      this.d.emitError(`Sync needs ${pct > 0 ? '+' : ''}${pct.toFixed(1)}% tempo, beyond the ±50% range`);
      return;
    }
    // Phase: compare both playheads at the moment the change takes effect (T), when our new rate starts.
    const T = this.d.ctx.currentTime + this.lead();
    const myPos = this.positionAtContextTime(T);
    const otherPos = other.positionAtContextTime(T);
    const offset = phaseAlignOffset(myPos, mine, otherPos, theirs, multiplier);
    this.s = { ...this.s, tempoPct: pct, tempoRange: Math.max(this.s.tempoRange, range) as TempoRange };
    const target = myPos + offset;
    this.exitLoopIfOutside(target);
    this.apply({ jumpTo: target });
    this.emit();
  }

  keySyncTo(other: Deck): void {
    const theirs = other.getState();
    const myKey = this.s.analysis?.key;
    if (!myKey || !theirs.analysis?.key) {
      this.d.emitError('Key sync needs a detected key on both decks');
      return;
    }
    const shift = keySyncShift(myKey, theirs.analysis.key, theirs.effectiveSemis);
    if (shift === null) throw new Error('keySyncShift found no candidate within ±6 semitones');
    const baseRate = 1 + this.s.tempoPct / 100;
    const pitch = shift - (this.s.keyLock ? 0 : 12 * Math.log2(baseRate));
    if (Math.abs(pitch) > 12 + 1e-9) {
      this.d.emitError(`Key sync needs ${pitch.toFixed(2)} st on the pitch knob (key lock is off), beyond ±12`);
      return;
    }
    this.setPitchSemis(pitch);
  }

  // ---------- diagnostics (tests) ----------

  /**
   * Median over ~0.3 s of (node-reported input time − what our time map predicts for it). The worklet
   * reports M(t + outputLatency) + inputLatency from process(); schedule() also posts M(t) once per
   * call, which the median discards.
   */
  async debugDrift(totalLatency: number, outputLatency: number): Promise<number> {
    const node = this.d.node;
    const diffs: number[] = [];
    await new Promise<void>((resolve) => {
      void node.setUpdateInterval(0.02, (inputTime) => {
        const now = this.d.ctx.currentTime;
        const expected = this.map.positionAt(now + outputLatency) + (totalLatency - outputLatency);
        diffs.push(inputTime - expected);
        if (diffs.length >= 15) resolve();
      });
    });
    await node.setUpdateInterval(0.1);
    diffs.sort((a, b) => a - b);
    return diffs[Math.floor(diffs.length / 2)];
  }
}

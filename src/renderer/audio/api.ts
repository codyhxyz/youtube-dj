// AudioEngine contract consumed by the UI. Implementation lives in src/renderer/audio/*. See spec.md §5.
import type { CrossfaderCurve, DeckId, HotCue, MusicalKey, TempoRange, TrackAnalysis } from '@shared/types';

export interface LoopState {
  startSec: number;
  endSec: number;
  active: boolean;
  /** Beat length if it's a beat loop, else null (manual in/out). */
  beats: number | null;
}

/** Snapshot emitted on every discrete change (not every frame — use deck.getPosition() for that). */
export interface DeckState {
  id: DeckId;
  trackId: string | null;
  loaded: boolean;
  playing: boolean;
  durationSec: number;
  /** Tempo fader, percent within ±tempoRange. */
  tempoPct: number;
  tempoRange: TempoRange;
  /** Current playback rate including nudge (1 = original). */
  rate: number;
  /** Pitch knob, semitones (-12..12, 0.01 resolution). */
  pitchSemis: number;
  keyLock: boolean;
  /** Actual pitch shift heard: pitchSemis + (keyLock ? 0 : 12*log2(rate)). */
  effectiveSemis: number;
  analysis: TrackAnalysis | null;
  /** Detected bpm * rate, or null. */
  effectiveBpm: number | null;
  /** Detected key transposed by effectiveSemis, or null. */
  effectiveKey: MusicalKey | null;
  cuePointSec: number;
  hotCues: HotCue[];
  loop: LoopState | null;
  quantize: boolean;
}

export interface Deck {
  readonly id: DeckId;
  /** Replaces whatever is loaded. Playable as soon as this resolves. Pauses. */
  load(trackId: string, buffer: AudioBuffer, opts: { analysis: TrackAnalysis | null; hotCues: HotCue[]; cuePointSec: number }): Promise<void>;
  /** Apply analysis that arrived after load (or a manual grid edit). */
  setAnalysis(analysis: TrackAnalysis): void;
  unload(): void;

  play(): void;
  pause(): void;
  togglePlay(): void;
  seek(sec: number): void;
  /** Smooth, interpolated playhead (s) — call every animation frame. */
  getPosition(): number;

  cueDown(): void;
  cueUp(): void;
  setCuePoint(sec: number): void;
  /** Empty pad → set; set pad → jump (and play if playing). */
  hotCue(index: number): void;
  deleteHotCue(index: number): void;

  beatLoop(beats: number): void;
  loopIn(): void;
  loopOut(): void;
  /** Exit if active, re-enable last loop if not. */
  toggleLoop(): void;
  loopHalve(): void;
  loopDouble(): void;
  beatJump(beats: number): void;

  setTempoPct(pct: number): void;
  setTempoRange(range: TempoRange): void;
  setPitchSemis(semis: number): void;
  setKeyLock(on: boolean): void;
  setQuantize(on: boolean): void;
  /** -1, 0 (release) or 1. While non-zero, rate is temporarily ±4%. */
  nudge(dir: -1 | 0 | 1): void;
  /** While playing: temporary rate bend from waveform drag (multiplier, 1 = none). */
  bend(multiplier: number): void;

  /** Match effective BPM (×½/×1/×2) then phase-align to `other`. No-op with error event if either lacks a grid. */
  syncTo(other: Deck): void;
  /** Smallest pitch shift (|Δ| ≤ 6 st) making this deck key-compatible with `other`. */
  keySyncTo(other: Deck): void;

  getState(): DeckState;
  subscribe(cb: (s: DeckState) => void): () => void;
  /** Post-fader peak level 0..1 for meters (call per frame). */
  getLevel(): number;
}

export interface ChannelParams {
  trim: number; // dB, -12..+12
  eqHigh: number; // dB, -Infinity (kill) .. +6
  eqMid: number;
  eqLow: number;
  /** -1 (full LPF) .. 0 (off) .. 1 (full HPF) */
  filter: number;
  /** 0..1 channel fader */
  fader: number;
  /** Headphone cue (PFL) on/off */
  cue: boolean;
}

export interface MixerState {
  channels: Record<DeckId, ChannelParams>;
  /** -1 (A) .. 1 (B) */
  crossfader: number;
  curve: CrossfaderCurve;
  /** 0..1 */
  master: number;
  /** 0 (cue only) .. 1 (master only) in headphones */
  cueMix: number;
  cueVolume: number;
}

export interface Mixer {
  setChannel(deck: DeckId, patch: Partial<ChannelParams>): void;
  setCrossfader(x: number): void;
  setCurve(curve: CrossfaderCurve): void;
  setMaster(v: number): void;
  setCueMix(v: number): void;
  setCueVolume(v: number): void;
  getState(): MixerState;
  subscribe(cb: (s: MixerState) => void): () => void;
  /** Master peak 0..1 (pre-limiter) and whether the limiter is reducing gain. */
  getMasterLevel(): { peak: number; limiting: boolean };
}

export interface RecorderState {
  recording: boolean;
  startedAt: number | null;
  lastSavedPath: string | null;
}

export interface AudioEngine {
  readonly context: AudioContext;
  readonly decks: Record<DeckId, Deck>;
  readonly mixer: Mixer;
  /** Decode bytes fetched from ytdj.audioUrl(). */
  decode(bytes: ArrayBuffer): Promise<AudioBuffer>;
  setMainOutput(deviceId: string): Promise<void>;
  setCueOutput(deviceId: string | null): Promise<void>;
  startRecording(): void;
  /** Stops and returns the encoded audio (webm/opus). */
  stopRecording(): Promise<Blob>;
  getRecorderState(): RecorderState;
  /** Fired for user-visible engine errors (e.g. "Sync needs a beatgrid on both decks"). */
  onError(cb: (deck: DeckId | null, message: string) => void): () => void;
  /** Master analyser for meters / tests. */
  readonly masterAnalyser: AnalyserNode;
}

/** Created once; resolves after the Signalsmith worklet is loaded. */
export type CreateAudioEngine = () => Promise<AudioEngine>;

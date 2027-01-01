// Dev-only harness: a fake engine, analysis and ytdj so the UI can be built and screenshotted in a
// plain browser. Selected only by `?mock=1` on the dev server (main.tsx gates it on import.meta.env.DEV).
// The real app never reaches this file.
import type { YtdjApi, YtdjBrowserApi } from '@shared/ipc';
import type {
  BrowserState,
  CachedTrack,
  CrossfaderCurve,
  DeckId,
  DownloadProgress,
  HotCue,
  Settings,
  TempoRange,
  ToolStatus,
  TrackAnalysis,
  TrackMeta,
  TrackPatch,
  WaveformData,
} from '@shared/types';
import { ANALYSIS_VERSION, type AnalyzeTrackProgressive } from '../analysis/api';
import type { AudioEngine, ChannelParams, Deck, DeckState, LoopState, Mixer, MixerState, RecorderState } from '../audio/api';
import { camelotCompat, camelotOf, transposeKey } from '../state/music';
import type { Services } from '../state/services';

// ---------- deterministic randomness ----------
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed: number) {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- catalog ----------
const ARTISTS = ['Halcyon Drift', 'Mara Okafor', 'Night Transit', 'Kestrel & Vane', 'Lumen Society', 'Ostra', 'The Lowlands', 'Juniper Fields', 'Coastline FM', 'Ivo Brandt', 'Sola Mei', 'Parallel Hearts'];
const TITLES = ['Afterglow Protocol', 'Seventh Floor', 'Glass Harbor', 'Run the Lights', 'Paper Satellites', 'Low Tide Club', 'Velvet Static', 'Northern Line', 'Hold the Room', 'Saltwater Radio', 'Midnight Ferry', 'Second Sun', 'Undertow', 'Golden Hour Edit', 'Signal to Noise', 'Basement Gospel', 'Heatwave 98', 'Cascade', 'Slow Burn', 'Open Water', 'Neon Psalm', 'Late Checkout', 'Copper Sky', 'All Night Long'];
const SUFFIX = ['', ' (Extended Mix)', ' (Club Mix)', ' (Original Mix)', '', ' (Dub)', ' [Live at Warehouse]', ''];

interface MockTrack {
  meta: TrackMeta;
  bpm: number;
  tonic: number;
  mode: 'major' | 'minor';
  firstBeat: number;
}

function art(seed: number): string {
  const h1 = seed % 360;
  const h2 = (h1 + 40 + (seed % 90)) % 360;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 90'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='hsl(${h1},55%,42%)'/><stop offset='1' stop-color='hsl(${h2},60%,18%)'/></linearGradient></defs><rect width='160' height='90' fill='url(#g)'/><circle cx='${40 + (seed % 80)}' cy='45' r='${18 + (seed % 20)}' fill='hsla(${h2},80%,75%,.35)'/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function makeTrack(i: number, idOverride?: string): MockTrack {
  const r = rng(i * 977 + 13);
  const id = idOverride ?? `mk${String(i).padStart(3, '0')}${'ABCDEFGHJK'[i % 10]}x_q`.slice(0, 11);
  const title = TITLES[i % TITLES.length] + SUFFIX[Math.floor(r() * SUFFIX.length)];
  const channel = ARTISTS[Math.floor(r() * ARTISTS.length)];
  const bpmPool = [120, 122, 123, 124, 125, 126, 128, 128, 130, 87, 174, 140, 98];
  const bpm = bpmPool[Math.floor(r() * bpmPool.length)];
  return {
    meta: {
      id,
      title: i === 7 ? 'Withheld Session (unavailable)' : `${channel} — ${title}`,
      channel,
      durationSec: Math.round(180 + r() * 260),
      thumbnailUrl: art(hash(id)),
      url: `https://www.youtube.com/watch?v=${id}`,
    },
    bpm,
    tonic: Math.floor(r() * 12),
    mode: r() > 0.45 ? 'minor' : 'major',
    firstBeat: 0.05 + r() * 0.4,
  };
}

const CATALOG: MockTrack[] = Array.from({ length: 40 }, (_, i) => makeTrack(i));
const byId = new Map(CATALOG.map((t) => [t.meta.id, t]));

function trackFor(id: string): MockTrack {
  let t = byId.get(id);
  if (!t) {
    t = makeTrack(hash(id) % 1000, id);
    byId.set(id, t);
  }
  return t;
}

function analysisOf(t: MockTrack): TrackAnalysis {
  return { version: ANALYSIS_VERSION, bpm: t.bpm, firstBeatSec: t.firstBeat, key: { tonic: t.tonic, mode: t.mode, camelot: camelotOf(t.tonic, t.mode), confidence: 0.7 } };
}

// ---------- waveform synthesis ----------
const waveCache = new Map<string, WaveformData>();
function waveformFor(id: string): WaveformData {
  const hit = waveCache.get(id);
  if (hit) return hit;
  const t = trackFor(id);
  const bps = 150;
  const length = Math.round((t.meta.durationSec ?? 240) * bps);
  const peak = new Uint8Array(length);
  const low = new Uint8Array(length);
  const mid = new Uint8Array(length);
  const high = new Uint8Array(length);
  const r = rng(hash(id));
  const beatLen = 60 / t.bpm;
  const barLen = beatLen * 4;
  for (let i = 0; i < length; i++) {
    const sec = i / bps;
    const beats = (sec - t.firstBeat) / beatLen;
    const ph = beats - Math.floor(beats);
    const beatInBar = ((Math.floor(beats) % 4) + 4) % 4;
    const phrase = Math.floor((sec - t.firstBeat) / (barLen * 16));
    const inIntro = sec < barLen * 8;
    const breakdown = phrase % 4 === 2;
    const energy = inIntro ? 0.55 : breakdown ? 0.35 : 1;
    const kick = breakdown ? 0 : Math.exp(-ph * 9);
    const snare = !breakdown && (beatInBar === 1 || beatInBar === 3) ? Math.exp(-ph * 14) : 0;
    const hat = Math.exp(-Math.abs(ph - 0.5) * 30);
    const pad = breakdown ? 0.55 + 0.2 * Math.sin(sec * 0.9) : 0.25;
    const n = r();
    const lo = Math.min(1, kick * 0.95 + 0.08 + n * 0.05) * energy;
    const md = Math.min(1, pad + snare * 0.6 + n * 0.15) * (0.6 + 0.4 * energy);
    const hi = Math.min(1, hat * 0.5 * (inIntro ? 0.4 : 1) + snare * 0.3 + n * 0.2) * energy;
    low[i] = lo * 255;
    mid[i] = md * 255;
    high[i] = hi * 255;
    peak[i] = Math.min(255, Math.max(lo, md * 0.8, hi * 0.6) * 235 + n * 20);
  }
  const w: WaveformData = { binsPerSecond: bps, length, peak, low, mid, high };
  waveCache.set(id, w);
  return w;
}

// ---------- engine ----------
const bufferIds = new WeakMap<AudioBuffer, string>();
const now = () => performance.now() / 1000;

class MockDeck implements Deck {
  private s: DeckState;
  private listeners = new Set<(s: DeckState) => void>();
  private anchorPos = 0;
  private anchorTime = now();
  private nudgeDir: -1 | 0 | 1 = 0;
  private bendMul = 1;
  private lastLoop: LoopState | null = null;
  private cueHeld = false;

  constructor(
    readonly id: DeckId,
    private mixerState: () => MixerState,
    private emitError: (deck: DeckId, msg: string) => void,
  ) {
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
  }

  private emit(patch: Partial<DeckState>) {
    const s = { ...this.s, ...patch };
    const rate = (1 + s.tempoPct / 100) * (this.nudgeDir ? 1 + this.nudgeDir * 0.04 : 1) * this.bendMul;
    s.rate = rate;
    s.effectiveSemis = s.pitchSemis + (s.keyLock ? 0 : 12 * Math.log2(1 + s.tempoPct / 100));
    s.effectiveBpm = s.analysis?.bpm ? s.analysis.bpm * (1 + s.tempoPct / 100) : null;
    s.effectiveKey = s.analysis?.key ? transposeKey(s.analysis.key, s.effectiveSemis) : null;
    this.s = s;
    for (const l of this.listeners) l(s);
  }

  private reanchor() {
    this.anchorPos = this.getPosition();
    this.anchorTime = now();
  }

  private beatLen(): number | null {
    const bpm = this.s.analysis?.bpm;
    return bpm ? 60 / bpm : null;
  }

  private snap(sec: number): number {
    const bl = this.beatLen();
    if (!this.s.quantize || !bl) return sec;
    const first = this.s.analysis?.firstBeatSec ?? 0;
    return first + Math.round((sec - first) / bl) * bl;
  }

  async load(trackId: string, buffer: AudioBuffer, opts: { analysis: TrackAnalysis | null; hotCues: HotCue[]; cuePointSec: number }) {
    await wait(60);
    this.anchorPos = opts.cuePointSec;
    this.anchorTime = now();
    this.lastLoop = null;
    this.emit({ trackId, loaded: true, playing: false, durationSec: buffer.duration, analysis: opts.analysis, hotCues: opts.hotCues, cuePointSec: opts.cuePointSec, loop: null });
  }
  setAnalysis(analysis: TrackAnalysis) {
    this.emit({ analysis });
  }
  unload() {
    this.emit({ trackId: null, loaded: false, playing: false, durationSec: 0, analysis: null, hotCues: [], loop: null });
  }
  play() {
    if (!this.s.loaded) return;
    this.reanchor();
    this.emit({ playing: true });
  }
  pause() {
    this.reanchor();
    this.emit({ playing: false });
  }
  togglePlay() {
    if (this.s.playing) this.pause();
    else this.play();
  }
  seek(sec: number) {
    this.anchorPos = Math.max(0, Math.min(this.s.durationSec, sec));
    this.anchorTime = now();
    this.emit({});
  }
  getPosition(): number {
    if (!this.s.loaded) return 0;
    let p = this.anchorPos + (this.s.playing ? (now() - this.anchorTime) * this.s.rate : 0);
    const l = this.s.loop;
    if (l?.active && p >= l.endSec && this.anchorPos < l.endSec) {
      const len = l.endSec - l.startSec;
      p = l.startSec + ((p - l.startSec) % len);
    }
    if (p >= this.s.durationSec) {
      p = this.s.durationSec;
      if (this.s.playing) queueMicrotask(() => this.pause());
    }
    return p;
  }
  cueDown() {
    if (this.s.playing) {
      this.anchorPos = this.s.cuePointSec;
      this.anchorTime = now();
      this.emit({ playing: false });
      return;
    }
    const pos = this.getPosition();
    if (Math.abs(pos - this.s.cuePointSec) < 0.02) {
      this.cueHeld = true;
      this.play();
    } else {
      this.emit({ cuePointSec: this.snap(pos) });
      this.seek(this.snap(pos));
    }
  }
  cueUp() {
    if (this.cueHeld) {
      this.cueHeld = false;
      this.anchorPos = this.s.cuePointSec;
      this.anchorTime = now();
      this.emit({ playing: false });
    }
  }
  setCuePoint(sec: number) {
    this.emit({ cuePointSec: sec });
  }
  hotCue(index: number) {
    const hit = this.s.hotCues.find((h) => h.index === index);
    if (hit) this.seek(hit.timeSec);
    else this.emit({ hotCues: [...this.s.hotCues, { index, timeSec: this.snap(this.getPosition()) }].sort((a, b) => a.index - b.index) });
  }
  deleteHotCue(index: number) {
    this.emit({ hotCues: this.s.hotCues.filter((h) => h.index !== index) });
  }
  beatLoop(beats: number) {
    const bl = this.beatLen();
    if (!bl) return this.emitError(this.id, 'Beat loops need a beatgrid; analysis has not finished.');
    const start = this.snap(this.getPosition());
    const loop = { startSec: start, endSec: start + beats * bl, active: true, beats };
    this.lastLoop = loop;
    this.emit({ loop });
  }
  loopIn() {
    const start = this.snap(this.getPosition());
    this.emit({ loop: { startSec: start, endSec: start + (this.beatLen() ?? 0.5) * 4, active: false, beats: null } });
  }
  loopOut() {
    const l = this.s.loop;
    if (!l) return;
    const loop = { ...l, endSec: this.snap(this.getPosition()), active: true, beats: null };
    this.lastLoop = loop;
    this.emit({ loop });
  }
  toggleLoop() {
    const l = this.s.loop ?? this.lastLoop;
    if (!l) return;
    this.reanchor();
    this.emit({ loop: { ...l, active: !l.active } });
  }
  loopHalve() {
    const l = this.s.loop;
    if (l) this.emit({ loop: { ...l, endSec: l.startSec + (l.endSec - l.startSec) / 2, beats: l.beats ? l.beats / 2 : null } });
  }
  loopDouble() {
    const l = this.s.loop;
    if (l) this.emit({ loop: { ...l, endSec: l.startSec + (l.endSec - l.startSec) * 2, beats: l.beats ? l.beats * 2 : null } });
  }
  beatJump(beats: number) {
    const bl = this.beatLen();
    if (!bl) return this.emitError(this.id, 'Beat jump needs a beatgrid.');
    this.seek(this.getPosition() + beats * bl);
  }
  setTempoPct(pct: number) {
    this.reanchor();
    this.emit({ tempoPct: Math.max(-this.s.tempoRange, Math.min(this.s.tempoRange, pct)) });
  }
  setTempoRange(range: TempoRange) {
    this.reanchor();
    this.emit({ tempoRange: range, tempoPct: Math.max(-range, Math.min(range, this.s.tempoPct)) });
  }
  setPitchSemis(semis: number) {
    this.emit({ pitchSemis: Math.round(Math.max(-12, Math.min(12, semis)) * 100) / 100 });
  }
  setKeyLock(on: boolean) {
    this.emit({ keyLock: on });
  }
  setQuantize(on: boolean) {
    this.emit({ quantize: on });
  }
  nudge(dir: -1 | 0 | 1) {
    this.reanchor();
    this.nudgeDir = dir;
    this.emit({});
  }
  bend(multiplier: number) {
    this.reanchor();
    this.bendMul = multiplier;
    this.emit({});
  }
  syncTo(other: Deck) {
    const o = other.getState();
    const bpm = this.s.analysis?.bpm;
    if (!bpm || !o.effectiveBpm) return this.emitError(this.id, 'Sync needs a beatgrid on both decks.');
    const options = [0.5, 1, 2].map((f) => ((o.effectiveBpm! * f) / bpm - 1) * 100);
    const pct = options.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
    if (Math.abs(pct) > 50) return this.emitError(this.id, `Sync needs ${pct.toFixed(1)}% tempo, beyond the ±50% range`);
    if (Math.abs(pct) > this.s.tempoRange) this.s.tempoRange = ([8, 16, 50] as const).find((r) => Math.abs(pct) <= r)!;
    this.setTempoPct(pct);
    const bl = 60 / bpm;
    const ob = 60 / o.analysis!.bpm!;
    const oPhase = (((other.getPosition() - (o.analysis!.firstBeatSec ?? 0)) / ob) % 1 + 1) % 1;
    const first = this.s.analysis?.firstBeatSec ?? 0;
    const idx = Math.round((this.getPosition() - first) / bl - oPhase);
    this.seek(first + (idx + oPhase) * bl);
  }
  keySyncTo(other: Deck) {
    const o = other.getState();
    const key = this.s.analysis?.key;
    if (!key || !o.effectiveKey) return this.emitError(this.id, 'Key sync needs a detected key on both decks.');
    const vinyl = this.s.keyLock ? 0 : 12 * Math.log2(1 + this.s.tempoPct / 100);
    const order = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6];
    for (const d of order) {
      if (camelotCompat(transposeKey(key, d + vinyl).camelot, o.effectiveKey.camelot)) return this.setPitchSemis(d);
    }
  }
  getState() {
    return this.s;
  }
  subscribe(cb: (s: DeckState) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  getLevel(): number {
    if (!this.s.playing || !this.s.trackId) return 0;
    const w = waveformFor(this.s.trackId);
    const i = Math.floor(this.getPosition() * w.binsPerSecond);
    const ch = this.mixerState().channels[this.id];
    return (w.peak[Math.min(w.length - 1, i)] / 255) * ch.fader * Math.pow(10, ch.trim / 20);
  }
}

class MockMixer implements Mixer {
  private s: MixerState;
  private listeners = new Set<(s: MixerState) => void>();
  levels: () => number = () => 0;
  constructor() {
    const ch = (): ChannelParams => ({ trim: 0, eqHigh: 0, eqMid: 0, eqLow: 0, filter: 0, fader: 0.8, cue: false });
    this.s = { channels: { A: ch(), B: ch() }, crossfader: 0, curve: 'smooth', master: 1, cueMix: 0.5, cueVolume: 0.7 };
  }
  private emit(patch: Partial<MixerState>) {
    this.s = { ...this.s, ...patch };
    for (const l of this.listeners) l(this.s);
  }
  setChannel(deck: DeckId, patch: Partial<ChannelParams>) {
    this.emit({ channels: { ...this.s.channels, [deck]: { ...this.s.channels[deck], ...patch } } });
  }
  setCrossfader(x: number) {
    this.emit({ crossfader: Math.max(-1, Math.min(1, x)) });
  }
  setCurve(curve: CrossfaderCurve) {
    this.emit({ curve });
  }
  setMaster(v: number) {
    this.emit({ master: v });
  }
  setCueMix(v: number) {
    this.emit({ cueMix: v });
  }
  setCueVolume(v: number) {
    this.emit({ cueVolume: v });
  }
  getState() {
    return this.s;
  }
  subscribe(cb: (s: MixerState) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  getMasterLevel() {
    const peak = this.levels() * this.s.master * 0.95;
    return { peak: Math.min(1.2, peak), limiting: peak > 0.98 };
  }
}

function createMockEngine(): AudioEngine {
  const context = new AudioContext();
  const mixer = new MockMixer();
  const errorListeners = new Set<(deck: DeckId | null, message: string) => void>();
  const emitError = (deck: DeckId, msg: string) => errorListeners.forEach((l) => l(deck, msg));
  const decks = { A: new MockDeck('A', () => mixer.getState(), emitError), B: new MockDeck('B', () => mixer.getState(), emitError) };
  mixer.levels = () => {
    const x = mixer.getState().crossfader;
    return decks.A.getLevel() * Math.min(1, 1 - x) + decks.B.getLevel() * Math.min(1, 1 + x);
  };
  let rec: RecorderState = { recording: false, startedAt: null, lastSavedPath: null };
  return {
    context,
    decks,
    mixer,
    masterAnalyser: context.createAnalyser(),
    async decode(bytes) {
      const id = new TextDecoder().decode(bytes);
      const t = trackFor(id);
      await wait(120);
      const sampleRate = 3000;
      const buffer = new AudioBuffer({ length: Math.round((t.meta.durationSec ?? 240) * sampleRate), sampleRate, numberOfChannels: 1 });
      bufferIds.set(buffer, id);
      return buffer;
    },
    async setMainOutput() {},
    async setCueOutput() {},
    startRecording() {
      rec = { ...rec, recording: true, startedAt: Date.now() };
    },
    async stopRecording() {
      rec = { ...rec, recording: false, startedAt: null };
      await wait(200);
      return new Blob(['mock'], { type: 'audio/webm' });
    },
    getRecorderState: () => rec,
    onError(cb) {
      errorListeners.add(cb);
      return () => errorListeners.delete(cb);
    },
  };
}

const mockAnalyze: AnalyzeTrackProgressive = async (buffer, onWaveform, opts) => {
  const id = bufferIds.get(buffer);
  if (!id) throw new Error('mock analyze: unknown buffer');
  await wait(150);
  const waveform = waveformFor(id);
  onWaveform(waveform);
  if (opts?.waveformOnly) return { waveform, analysis: null };
  await wait(700);
  return { waveform, analysis: analysisOf(trackFor(id)) };
};

// ---------- YouTube browser ----------
/** Toolbar state only; there is no page. It opens on a video, and ?browse=error makes the first load fail. */
function createMockBrowser(): YtdjBrowserApi {
  const listeners = new Set<(s: BrowserState) => void>();
  const { id, title } = CATALOG[21].meta;
  const watch = { url: `https://www.youtube.com/watch?v=${id}`, video: { id, title }, canGoBack: true, canGoForward: false };
  const front = { url: 'https://www.youtube.com/', video: null, canGoBack: false, canGoForward: true };
  let failNext = new URLSearchParams(location.search).get('browse') === 'error';
  let state: BrowserState = { url: '', loading: false, canGoBack: false, canGoForward: false, video: null, muted: true, error: null };
  const set = (patch: Partial<BrowserState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l(state));
  };
  const open = async (page: Partial<BrowserState>) => {
    set({ loading: true, error: null });
    await wait(400);
    set(failNext ? { loading: false, error: 'ERR_INTERNET_DISCONNECTED (-106) loading https://www.youtube.com/' } : { loading: false, ...page });
    failNext = false;
  };
  return {
    async show() {
      if (!state.url && !state.loading && !state.error) void open(watch);
    },
    async hide() {},
    back: () => open(front),
    forward: () => open(watch),
    reload: () => open(state.url ? {} : watch),
    home: () => open({ ...front, canGoBack: true, canGoForward: false }),
    async setMuted(muted) {
      set({ muted });
    },
    getState: async () => state,
    onState(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onPick: () => () => {},
  };
}

// ---------- ytdj ----------
function createMockYtdj(): YtdjApi {
  const params = new URLSearchParams(location.search);
  const library = new Map<string, CachedTrack>();
  const progress = new Set<(p: DownloadProgress) => void>();
  const toolListeners = new Set<(s: ToolStatus) => void>();
  const inflight = new Map<string, Promise<CachedTrack>>();

  const cache = (meta: TrackMeta, analyzed: boolean, daysAgo: number): CachedTrack => {
    const t = trackFor(meta.id);
    const ct: CachedTrack = {
      ...meta,
      fileName: `${meta.id}.webm`,
      bytes: 4_000_000,
      addedAt: Date.now() - daysAgo * 86400_000,
      lastPlayedAt: null,
      analysis: analyzed ? analysisOf(t) : null,
      hotCues: analyzed ? [{ index: 0, timeSec: t.firstBeat + (60 / t.bpm) * 64 }, { index: 2, timeSec: t.firstBeat + (60 / t.bpm) * 192 }] : [],
      cuePointSec: analyzed ? t.firstBeat : 0,
    };
    library.set(meta.id, ct);
    return ct;
  };
  CATALOG.slice(0, 14).forEach((t, i) => i !== 7 && cache(t.meta, true, i * 1.5));

  let settings: Settings = { view: 'essentials', mainOutputDeviceId: 'default', cueOutputDeviceId: null, tempoRange: 8, keyLockDefault: true, quantize: true, crossfaderCurve: 'smooth', midiMappings: {} };
  const toolMode = params.get('tool');
  const tool: ToolStatus = {
    ytdlp: { path: '~/Library/Application Support/YouTube DJ/bin/yt-dlp', version: toolMode === 'error' ? null : '2026.11.20', lastUpdateCheck: Date.now() - 3600_000, updating: toolMode === 'updating' },
    jsRuntime: { name: 'deno', path: '~/Library/Application Support/YouTube DJ/bin/deno', version: '2.9.8' },
    ready: toolMode !== 'error' && toolMode !== 'updating',
    error: toolMode === 'error' ? 'ERROR: [youtube] n challenge solving failed: Some formats may be missing. Ensure you have a supported JavaScript runtime and challenge solver script distribution installed.' : null,
  };

  return {
    isTest: false,
    browser: createMockBrowser(),
    async search(q, limit = 20) {
      await wait(350);
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const scored = CATALOG.map((t) => ({ t, s: words.filter((w) => t.meta.title.toLowerCase().includes(w)).length }));
      const hits = scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.t.meta);
      const rest = CATALOG.filter((t) => !hits.includes(t.meta)).map((t) => t.meta);
      return [...hits, ...rest].slice(0, limit);
    },
    async resolve(input) {
      await wait(300);
      if (/list=/.test(input)) return CATALOG.slice(20, 30).map((t) => t.meta);
      const m = /(?:v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(input);
      return [trackFor(m ? m[1] : input.trim().slice(0, 11)).meta];
    },
    download(meta) {
      const have = library.get(meta.id);
      if (have) return Promise.resolve(have);
      const running = inflight.get(meta.id);
      if (running) return running;
      const p = (async () => {
        const emit = (d: DownloadProgress) => progress.forEach((l) => l(d));
        emit({ id: meta.id, phase: 'queued', percent: 0, speed: null });
        for (let pct = 0; pct <= 100; pct += 7) {
          await wait(70);
          emit({ id: meta.id, phase: 'downloading', percent: pct, speed: 2_400_000 });
          if (meta.title.includes('(unavailable)') && pct > 30) {
            const error = `ERROR: [youtube] ${meta.id}: Video unavailable. This video contains content from a label, who has blocked it in your country on copyright grounds`;
            emit({ id: meta.id, phase: 'error', percent: pct, speed: null, error });
            throw new Error(error);
          }
        }
        emit({ id: meta.id, phase: 'done', percent: 100, speed: null });
        // Like the real one, the download's own metadata wins over what the caller passed.
        return cache(trackFor(meta.id).meta, false, 0);
      })();
      inflight.set(meta.id, p);
      p.finally(() => inflight.delete(meta.id)).catch(() => {});
      return p;
    },
    onDownloadProgress(cb) {
      progress.add(cb);
      return () => progress.delete(cb);
    },
    audioUrl: (id) => `data:text/plain,${encodeURIComponent(id)}`,
    async listLibrary() {
      return [...library.values()];
    },
    async updateTrack(id, patch: TrackPatch) {
      const t = library.get(id);
      if (!t) throw new Error(`Track ${id} is not in the library`);
      const next = { ...t, ...patch };
      library.set(id, next);
      return next;
    },
    async removeTrack(id) {
      library.delete(id);
    },
    async getSettings() {
      return settings;
    },
    async setSettings(patch) {
      settings = { ...settings, ...patch };
      return settings;
    },
    async saveRecording(_data, fileName) {
      await wait(150);
      return `~/Music/YouTube DJ/Recordings/${fileName}`;
    },
    async revealInFinder(path) {
      console.info('[mock] reveal', path);
    },
    async toolStatus() {
      return tool;
    },
    onToolStatus(cb) {
      toolListeners.add(cb);
      return () => toolListeners.delete(cb);
    },
    async updateTools() {
      await wait(500);
      return tool;
    },
  };
}

export async function createMockServices(): Promise<Services> {
  return { engine: createMockEngine(), ytdj: createMockYtdj(), analyze: mockAnalyze, installTestHooks: null, mock: true };
}

// AudioEngine implementation (spec §5). One AudioContext, two decks, one mixer.
// Patched copy of signalsmith-stretch (see the header of vendor/signalsmith-stretch.mjs for why).
// The worklet module is served as its own file (same origin) rather than the library's default
// blob: URL, so the app's CSP can keep `script-src 'self'` without `blob:`.
import SignalsmithStretch, { type SignalsmithStretchNode } from './vendor/signalsmith-stretch.mjs';
import stretchModuleUrl from './vendor/signalsmith-stretch.mjs?url';
import type { DeckId } from '@shared/types';
import type { AudioEngine, CreateAudioEngine, RecorderState } from './api';
import { DeckImpl } from './deck';
import { MixerImpl } from './mixer';

export type { AudioEngine } from './api';

/**
 * Stretcher block/interval. The worklet (vendor/signalsmith-stretch.mjs, patch 2) transposes by
 * resampling, so a PITCH change is heard on the next render quantum whatever the block size
 * (measured 7–10 ms to crossover, 9–15 ms to 90 %, in the e2e spec). The block size only sets:
 *  - TEMPO change and transport latency: play/cue/seek are heard outputLatency/k + LEAD_MARGIN after
 *    the call (outputLatency = blockMs/2), a tempo change outputLatency/k after;
 *  - stretch quality. Measured in Chromium, 48 kHz, residual after fitting the exact expected tones
 *    (55 + 440 + 1760 Hz; lower is cleaner) at 0/0, +2 st/+6 %, −3 st/−4 %, +5 st/0 %:
 *      120/30:   −64 −59 −60 −56 dB   play latency ≈ 70 ms
 *       90/22.5: −59 −63 −56 −56 dB   play latency ≈ 55 ms
 *       80/20:   −67 −57 −50 −53 dB   play latency ≈ 50 ms
 *    Transient smear (click trains) was the same for all of them.
 * 90 ms / 22.5 ms (4× overlap) keeps tempo changes inside the ~50 ms target (45 ms) with tonal
 * quality as good as the 120 ms default; 80 ms buys 5 ms of latency for a measurably dirtier
 * −3 st case.
 */
export const STRETCH_CONFIG = { blockMs: 90, intervalMs: 22.5 } as const;

/**
 * Chromium's DynamicsCompressorNode delays its input by a fixed 6 ms lookahead. The master limiter
 * sits in the output path, so everything heard is this much later than the decks render it; the
 * playhead accounts for it. (Measured: master output lags the time map by 7.5 ms with ±0.75 ms
 * spread across block sizes, pitch ±12 st and tempo ±8 %; the other ~1.5 ms is EQ group delay.)
 */
export const LIMITER_LOOKAHEAD = 0.006;

/**
 * Added to the stretcher's output latency when scheduling position changes (play/cue/seek), to
 * cover the postMessage hop to the audio thread and main-thread currentTime lagging the render clock
 * by up to one device callback. If a change arrives after its start time, the start of the new
 * material is skipped; with 10 ms, cueing onto a click lands within ~1.5 ms of the time map
 * (e2e spec). Longer margins only add latency: the first transient after a jump comes out like any
 * transient through the phase vocoder (measured 40–100 % peak with every margin up to 55 ms).
 */
export const LEAD_MARGIN = 0.01;

export interface EngineLatency {
  /** Stretch input + output latency (s). */
  total: number;
  /** Stretch output latency (s): how far ahead of the heard time the node renders. */
  output: number;
}

/**
 * The worklet's start() schedules at (its currentTime + output latency) and resolves with that
 * segment; schedule({}) resolves with a segment at its plain currentTime. Sent back to back they are
 * handled between the same two render quanta, so the difference is the output latency exactly
 * (a straddled quantum only makes it larger, hence the min over a few tries).
 */
async function measureOutputLatency(node: SignalsmithStretchNode, ctx: AudioContext): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const [a, b] = await Promise.all([node.schedule({ active: false }), node.start()]);
    best = Math.min(best, b.output - a.output);
  }
  await node.schedule({ active: false, input: 0, output: ctx.currentTime, loopStart: 0, loopEnd: 0 });
  return best;
}

async function createStretch(ctx: AudioContext, blockMs: number, intervalMs: number): Promise<{ node: SignalsmithStretchNode; latency: EngineLatency }> {
  // Keep the library's default 1 input / 1 stereo output: its process() indexes inputList[0] even in
  // buffer mode, so a node with zero inputs throws on the audio thread.
  const node = await SignalsmithStretch(ctx);
  await node.configure({ blockMs, intervalMs });
  const total = await node.latency();
  const output = await measureOutputLatency(node, ctx);
  if (!(output > 0 && output < total)) throw new Error(`Stretch node reported output latency ${output}s outside (0, ${total}s)`);
  return { node, latency: { total, output } };
}

class Engine implements AudioEngine {
  readonly decks: Record<DeckId, DeckImpl>;
  readonly mixer: MixerImpl;
  readonly masterAnalyser: AnalyserNode;
  private readonly cueEl: HTMLAudioElement;
  private recorder: MediaRecorder | null = null;
  private recChunks: Blob[] = [];
  private rec: RecorderState = { recording: false, startedAt: null, lastSavedPath: null };
  private errorListeners = new Set<(deck: DeckId | null, message: string) => void>();
  private lastHeard = 0;
  private leadMargin = LEAD_MARGIN;

  constructor(
    readonly context: AudioContext,
    private nodes: Record<DeckId, SignalsmithStretchNode>,
    public latency: EngineLatency,
  ) {
    this.mixer = new MixerImpl(context);
    this.masterAnalyser = this.mixer.masterAnalyser;
    const mk = (id: DeckId) => {
      nodes[id].connect(this.mixer.strips[id].input);
      return new DeckImpl(id, {
        ctx: context,
        node: nodes[id],
        strip: this.mixer.strips[id],
        outputLatency: () => this.latency.output,
        leadMargin: () => this.leadMargin,
        heardTime: () => this.heardTime(),
        emitError: (m) => this.emitError(id, m),
      });
    };
    this.decks = { A: mk('A'), B: mk('B') };
    this.cueEl = new Audio();
    this.cueEl.autoplay = false;
  }

  /**
   * Context time (in the decks' render clock) of the audio leaving the output device now:
   * the context's output timestamp interpolated with performance.now(), minus the limiter lookahead.
   * Monotonic.
   */
  heardTime(): number {
    const ctx = this.context;
    const ct = ctx.currentTime;
    let t = ct;
    if (ctx.state === 'running') {
      const ts = ctx.getOutputTimestamp();
      if (ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0) {
        t = Math.min(ct, ts.contextTime + (performance.now() - ts.performanceTime) / 1000);
      }
    }
    t -= LIMITER_LOOKAHEAD;
    // Tiny backwards steps come from timestamp jitter; never let the playhead run backwards for them.
    if (t < this.lastHeard && this.lastHeard - t < 0.05) t = this.lastHeard;
    this.lastHeard = t;
    return t;
  }

  emitError(deck: DeckId | null, message: string): void {
    if (this.errorListeners.size === 0) console.error(`[audio] ${deck ?? 'engine'}: ${message}`);
    for (const l of this.errorListeners) l(deck, message);
  }

  onError(cb: (deck: DeckId | null, message: string) => void): () => void {
    this.errorListeners.add(cb);
    return () => this.errorListeners.delete(cb);
  }

  decode(bytes: ArrayBuffer): Promise<AudioBuffer> {
    return this.context.decodeAudioData(bytes);
  }

  async setMainOutput(deviceId: string): Promise<void> {
    // AudioContext.setSinkId (Chromium 110+) isn't in TypeScript's DOM lib yet.
    const ctx = this.context as AudioContext & { setSinkId(sinkId: string): Promise<void> };
    await ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
  }

  async setCueOutput(deviceId: string | null): Promise<void> {
    if (deviceId === null) {
      this.cueEl.pause();
      this.cueEl.srcObject = null;
      return;
    }
    if (!this.cueEl.srcObject) this.cueEl.srcObject = this.mixer.cueStream.stream;
    await this.cueEl.setSinkId(deviceId === 'default' ? '' : deviceId);
    await this.cueEl.play();
  }

  startRecording(): void {
    if (this.recorder) throw new Error('Already recording');
    const mimeType = 'audio/webm;codecs=opus';
    if (!MediaRecorder.isTypeSupported(mimeType)) throw new Error(`MediaRecorder cannot encode ${mimeType}`);
    const rec = new MediaRecorder(this.mixer.recordStream.stream, { mimeType, audioBitsPerSecond: 256_000 });
    this.recChunks = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) this.recChunks.push(e.data);
    };
    rec.onerror = (e) => this.emitError(null, `Recording failed: ${(e as Event & { error?: DOMException }).error?.message ?? 'unknown MediaRecorder error'}`);
    rec.start(1000);
    this.recorder = rec;
    this.rec = { ...this.rec, recording: true, startedAt: Date.now() };
  }

  stopRecording(): Promise<Blob> {
    const rec = this.recorder;
    if (!rec) return Promise.reject(new Error('Not recording'));
    return new Promise((resolve) => {
      rec.onstop = () => {
        this.recorder = null;
        this.rec = { ...this.rec, recording: false, startedAt: null };
        resolve(new Blob(this.recChunks, { type: rec.mimeType }));
      };
      rec.stop();
    });
  }

  getRecorderState(): RecorderState {
    return this.rec;
  }

  /** Test/diagnostic access to the stretch nodes (e.g. to try other block sizes). */
  readonly debug = {
    nodes: () => this.nodes,
    setLeadMargin: (s: number) => {
      this.leadMargin = s;
    },
    reconfigure: async (blockMs: number, intervalMs: number) => {
      for (const id of ['A', 'B'] as const) {
        const node = this.nodes[id];
        await node.configure({ blockMs, intervalMs });
        const total = await node.latency();
        const output = await measureOutputLatency(node, this.context);
        this.latency = { total, output };
      }
      return this.latency;
    },
  };
}

export const createAudioEngine: CreateAudioEngine = async () => {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  SignalsmithStretch.moduleUrl = stretchModuleUrl;
  const [a, b] = await Promise.all([
    createStretch(ctx, STRETCH_CONFIG.blockMs, STRETCH_CONFIG.intervalMs),
    createStretch(ctx, STRETCH_CONFIG.blockMs, STRETCH_CONFIG.intervalMs),
  ]);
  return new Engine(ctx, { A: a.node, B: b.node }, a.latency);
};

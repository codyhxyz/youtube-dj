// Audio harness: boots the real engine (and analysis worker) in Chromium and exposes helpers the
// Playwright spec (tests/e2e/audio-engine.spec.ts) calls through page.evaluate.
import type { DeckId } from '@shared/types';
import { analyzeTrack } from '../../src/renderer/analysis/index';
import type { AudioEngine } from '../../src/renderer/audio/api';
import type { DeckImpl } from '../../src/renderer/audio/deck';
import { createAudioEngine, LIMITER_LOOKAHEAD, type EngineLatency } from '../../src/renderer/audio/index';
import { Isolator } from '../../src/renderer/audio/mixer';
import { analyserPeakHz, installTestHooks } from '../../src/renderer/audio/test-hooks';

type DebugEngine = AudioEngine & {
  latency: EngineLatency;
  decks: Record<DeckId, DeckImpl>;
  debug: { reconfigure(blockMs: number, intervalMs: number): Promise<EngineLatency>; setLeadMargin(s: number): void };
};

const status = document.getElementById('status')!;

// ---------- signals ----------

function stereo(ctx: BaseAudioContext, data: Float32Array): AudioBuffer {
  const b = new AudioBuffer({ numberOfChannels: 2, length: data.length, sampleRate: ctx.sampleRate });
  b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  b.copyToChannel(data as Float32Array<ArrayBuffer>, 1);
  return b;
}

function sineData(sr: number, hz: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / sr);
  return out;
}

/** Pink noise (Paul Kellet's filter), scaled to the given RMS. Deterministic. */
function pinkData(sr: number, seconds: number, rms: number): Float32Array {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = rnd();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
  let s = 0;
  for (let i = 0; i < n; i++) s += out[i] * out[i];
  const k = rms / Math.sqrt(s / n);
  for (let i = 0; i < n; i++) out[i] *= k;
  return out;
}

/** Short decaying 2 kHz burst at each time in `at` (seconds). */
function clicksData(sr: number, seconds: number, at: number[], amp = 0.8): Float32Array {
  const out = new Float32Array(Math.round(seconds * sr));
  const len = Math.round(0.01 * sr);
  for (const t of at) {
    const s = Math.round(t * sr);
    for (let i = 0; i < len && s + i < out.length; i++) out[s + i] += amp * Math.sin((2 * Math.PI * 2000 * i) / sr) * Math.exp(-i / (0.002 * sr));
  }
  return out;
}

function rmsOf(x: Float32Array, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

/** Goertzel magnitude of `x[from..from+n)` at `hz`, normalised so a sine of amplitude A gives ≈A. */
function goertzel(x: Float32Array, from: number, n: number, hz: number, sr: number): number {
  const w = (2 * Math.PI * hz) / sr;
  const c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < n; i++) {
    // Hann window
    const v = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
    const s0 = v + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const re = s1 - s2 * Math.cos(w);
  const im = s2 * Math.sin(w);
  return (Math.sqrt(re * re + im * im) * 2) / (n * 0.5);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wrapPi = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Onset of the loudest click in a recording: first sample within 20 ms before the peak reaching 20 % of it. */
function clickOnset(rec: { startTime: number; samples: Float32Array }, sr: number): { time: number; peak: number } {
  const x = rec.samples;
  let k = 0;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[k])) k = i;
  const peak = Math.abs(x[k]);
  let onset = k;
  for (let i = Math.max(0, k - Math.round(0.02 * sr)); i <= k; i++) {
    if (Math.abs(x[i]) >= 0.2 * peak) {
      onset = i;
      break;
    }
  }
  return { time: rec.startTime + onset / sr, peak };
}

// ---------- harness ----------

async function boot() {
  const engine = (await createAudioEngine()) as DebugEngine;
  installTestHooks(engine);
  const ctx = engine.context;
  await ctx.resume();
  await ctx.audioWorklet.addModule(new URL('./tap-worklet.js', document.baseURI).href);
  const tap = new AudioWorkletNode(ctx, 'tap', { numberOfOutputs: 0 });
  engine.masterAnalyser.connect(tap);
  const errors: string[] = [];
  engine.onError((deck, message) => errors.push(`${deck}: ${message}`));

  const tapRecord = async (seconds: number, during: () => Promise<number | void>) => {
    const done = new Promise<{ startTime: number; samples: Float32Array }>((resolve) => {
      tap.port.onmessage = (e) => resolve(e.data);
    });
    tap.port.postMessage({ cmd: 'start', seconds });
    await sleep(30);
    const mark = await during();
    tap.port.postMessage({ cmd: 'stop' });
    return { ...(await done), mark };
  };

  const resetDeck = (id: DeckId) => {
    const d = engine.decks[id];
    d.pause();
    d.setPitchSemis(0);
    d.setTempoRange(50);
    d.setTempoPct(0);
    d.setKeyLock(true);
    d.nudge(0);
    d.bend(1);
  };

  const resetMixer = () => {
    for (const id of ['A', 'B'] as const) engine.mixer.setChannel(id, { trim: 0, eqHigh: 0, eqMid: 0, eqLow: 0, filter: 0, fader: 1, cue: false });
    engine.mixer.setCrossfader(0);
    engine.mixer.setCurve('smooth');
    engine.mixer.setMaster(1);
  };

  const api = {
    info: () => ({ sampleRate: ctx.sampleRate, latency: engine.latency, baseLatency: ctx.baseLatency, outputLatency: ctx.outputLatency, state: ctx.state }),
    errors: () => errors,
    reconfigure: (blockMs: number, intervalMs: number) => engine.debug.reconfigure(blockMs, intervalMs),
    setLeadMargin: (s: number) => engine.debug.setLeadMargin(s),
    /** Plays from a paused cue that sits right on a click; returns the click's level and timing. */
    cueOnClick: async () => {
      const deck = engine.decks.A;
      await api.loadSingleClick('A', 3, 6);
      deck.seek(3 - 0.002);
      await sleep(150);
      const rec = await tapRecord(0.8, async () => {
        await sleep(100);
        const t = ctx.currentTime;
        deck.play();
        await sleep(500);
        return t;
      });
      deck.pause();
      const c = clickOnset(rec, ctx.sampleRate);
      return { peak: c.peak, errorMs: (deck.positionAtContextTime(c.time - LIMITER_LOOKAHEAD) - 3) * 1000, latencyMs: (c.time - (rec.mark as number)) * 1000 };
    },
    reset: async () => {
      resetDeck('A');
      resetDeck('B');
      engine.decks.A.unload();
      engine.decks.B.unload();
      resetMixer();
      await sleep(150);
    },
    loadSine: (deck: DeckId, hz: number, seconds: number) => window.__ytdjTest!.loadSine(deck, hz, seconds),
    loadPink: (deck: DeckId, seconds: number, rms: number) => engine.decks[deck].load('pink', stereo(ctx, pinkData(ctx.sampleRate, seconds, rms)), { analysis: null, hotCues: [], cuePointSec: 0 }),
    loadTone: (deck: DeckId, hz: number, seconds: number, amp: number) => engine.decks[deck].load('tone', stereo(ctx, sineData(ctx.sampleRate, hz, seconds, amp)), { analysis: null, hotCues: [], cuePointSec: 0 }),
    loadClicks: async (deck: DeckId, bpm: number, firstBeat: number, seconds: number) => {
      const at: number[] = [];
      for (let t = firstBeat; t < seconds; t += 60 / bpm) at.push(t);
      await engine.decks[deck].load('clicks', stereo(ctx, clicksData(ctx.sampleRate, seconds, at)), {
        analysis: { version: 1, bpm, firstBeatSec: firstBeat, key: null },
        hotCues: [],
        cuePointSec: 0,
      });
    },
    loadSingleClick: (deck: DeckId, at: number, seconds: number) =>
      engine.decks[deck].load('click', stereo(ctx, clicksData(ctx.sampleRate, seconds, [at])), { analysis: null, hotCues: [], cuePointSec: 0 }),
    dominant: () => window.__ytdjTest!.dominantFrequency(),
    rms: () => window.__ytdjTest!.masterRms(),
    sleep,

    /** Positions sampled every animation frame for `ms`, with performance.now() stamps. */
    samplePositions: async (deck: DeckId, ms: number) => {
      const out: { t: number; pos: number }[] = [];
      const end = performance.now() + ms;
      while (performance.now() < end) {
        await new Promise((r) => requestAnimationFrame(r));
        out.push({ t: performance.now(), pos: engine.decks[deck].getPosition() });
      }
      return out;
    },

    /**
     * Plays a sine, changes pitch mid-stream and finds when the output frequency actually changes.
     * Returns the delay (ms of render time) from the call until the new tone is louder than the old
     * one (crossover) and until it reaches 90 % of its final level.
     */
    pitchLatency: async (baseHz: number, fromSemis: number, semis: number) => {
      const deck = engine.decks.A;
      const fromHz = baseHz * Math.pow(2, fromSemis / 12);
      const toHz = baseHz * Math.pow(2, semis / 12);
      const rec = await tapRecord(1.2, async () => {
        await sleep(400);
        const t = ctx.currentTime;
        deck.setPitchSemis(semis);
        await sleep(600);
        return t;
      });
      const sr = ctx.sampleRate;
      const x = rec.samples;
      // Window long enough to separate the two tones (≥ 4 cycles of their difference), max 20 ms.
      const n = Math.round(Math.min(0.02, Math.max(0.008, 4 / Math.abs(toHz - fromHz))) * sr);
      const hop = Math.round(0.0005 * sr);
      const series: { t: number; a: number; b: number }[] = [];
      for (let i = 0; i + n < x.length; i += hop) {
        series.push({ t: rec.startTime + (i + n / 2) / sr, a: goertzel(x, i, n, fromHz, sr), b: goertzel(x, i, n, toHz, sr) });
      }
      const finalB = series.slice(-40).reduce((s, p) => s + p.b, 0) / 40;
      const mark = rec.mark as number;
      const after = series.filter((p) => p.t > mark);
      const cross = after.find((p) => p.b > p.a);
      const ninety = after.find((p) => p.b >= 0.9 * finalB);
      return {
        crossoverMs: cross ? (cross.t - mark) * 1000 : null,
        ninetyMs: ninety ? (ninety.t - mark) * 1000 : null,
        finalB,
      };
    },

    /**
     * Seeks onto a click while playing and checks the click comes out when the time map says that
     * position is playing, at full level: proves the scheduling lead covers the node latency (a
     * too-short lead would skip the start of the jump target and clip the click).
     */
    seekOntoClick: async () => {
      const deck = engine.decks.A;
      await api.loadSingleClick('A', 3, 6);
      deck.seek(1);
      deck.play();
      await sleep(300);
      const rec = await tapRecord(1.0, async () => {
        await sleep(200);
        deck.seek(3 - 0.002);
        await sleep(500);
      });
      deck.pause();
      const c = clickOnset(rec, ctx.sampleRate);
      return { peak: c.peak, errorMs: (deck.positionAtContextTime(c.time - LIMITER_LOOKAHEAD) - 3) * 1000 };
    },

    /** The same click reached by playing through it: reference level and timing error. */
    playThroughClick: async () => {
      const deck = engine.decks.A;
      await api.loadSingleClick('A', 3, 6);
      deck.seek(2.4);
      const rec = await tapRecord(1.2, async () => {
        deck.play();
        await sleep(1000);
      });
      deck.pause();
      const c = clickOnset(rec, ctx.sampleRate);
      return { peak: c.peak, errorMs: (deck.positionAtContextTime(c.time - LIMITER_LOOKAHEAD) - 3) * 1000 };
    },

    /** Time from play() (main-thread context time) until the first sound comes out of the master. */
    playLatency: async () => {
      const deck = engine.decks.A;
      await api.loadTone('A', 1000, 5, 0.5);
      await sleep(200);
      const rec = await tapRecord(0.6, async () => {
        await sleep(100);
        const t = ctx.currentTime;
        deck.play();
        await sleep(400);
        return t;
      });
      deck.pause();
      const x = rec.samples;
      const first = x.findIndex((v) => Math.abs(v) > 0.05);
      return first < 0 ? null : (rec.startTime + first / ctx.sampleRate - (rec.mark as number)) * 1000;
    },

    /**
     * Sweeps pitch (or tempo) in fast steps on a sine and reports the worst burst of energy above 6 kHz (dB
     * relative to the signal), in 3 ms windows. A clean sine at 440–1000 Hz has essentially nothing
     * up there; a click or discontinuity is broadband and shows up as a spike.
     */
    sweepClicks: async (param: 'pitch' | 'tempo', steps: number[], stepMs: number) => {
      const deck = engine.decks.A;
      const rec = await tapRecord((steps.length * stepMs) / 1000 + 0.4, async () => {
        for (const v of steps) {
          if (param === 'pitch') deck.setPitchSemis(v);
          else deck.setTempoPct(v);
          await sleep(stepMs);
        }
        await sleep(100);
      });
      const sr = ctx.sampleRate;
      const hp = new Float32Array(rec.samples.length);
      // 4th-order Butterworth-ish high-pass at 6 kHz via two biquads
      const bq = (x: Float32Array, y: Float32Array) => {
        const w = (2 * Math.PI * 6000) / sr, cw = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
        const b0 = (1 + cw) / 2 / a0, b1 = -(1 + cw) / a0, b2 = b0, a1 = (-2 * cw) / a0, a2 = (1 - al) / a0;
        let z1 = 0, z2 = 0;
        for (let i = 0; i < x.length; i++) { const v = x[i]; const o = b0 * v + z1; z1 = b1 * v - a1 * o + z2; z2 = b2 * v - a2 * o; y[i] = o; }
      };
      bq(rec.samples, hp);
      bq(hp, hp);
      const total = rmsOf(rec.samples, Math.round(0.05 * sr));
      const win = Math.round(0.003 * sr);
      let worst = 0;
      for (let i = Math.round(0.05 * sr); i + win < hp.length; i += win) worst = Math.max(worst, rmsOf(hp, i, i + win));
      return 20 * Math.log10(worst / total);
    },

    /** Offline check of the isolator alone: pink noise RMS in vs out, and per-frequency gain. */
    isolatorOffline: async (bands: { low: number; mid: number; high: number }) => {
      const sr = 48000;
      const off = new OfflineAudioContext({ numberOfChannels: 1, length: sr * 4, sampleRate: sr });
      const iso = new Isolator(off);
      iso.low.gain.value = bands.low;
      iso.mid.gain.value = bands.mid;
      iso.high.gain.value = bands.high;
      const src = new AudioBufferSourceNode(off, { buffer: stereo(off, pinkData(sr, 4, 0.1)) });
      src.connect(iso.input);
      iso.output.connect(off.destination);
      src.start();
      const out = (await off.startRendering()).getChannelData(0);
      const skip = sr; // let filters settle
      return { inRms: 0.1, outRms: rmsOf(out, skip) };
    },

    /** Isolator magnitude response at the given frequencies (dB), via sine bursts rendered offline. */
    isolatorResponse: async (freqs: number[], bands: { low: number; mid: number; high: number }) => {
      const sr = 48000;
      const res: number[] = [];
      for (const f of freqs) {
        const off = new OfflineAudioContext({ numberOfChannels: 1, length: sr, sampleRate: sr });
        const iso = new Isolator(off);
        iso.low.gain.value = bands.low;
        iso.mid.gain.value = bands.mid;
        iso.high.gain.value = bands.high;
        const osc = new OscillatorNode(off, { frequency: f });
        osc.connect(iso.input);
        iso.output.connect(off.destination);
        osc.start();
        const out = (await off.startRendering()).getChannelData(0);
        res.push(20 * Math.log10(rmsOf(out, sr / 2) * Math.SQRT2));
      }
      return res;
    },

    peakHz: () => analyserPeakHz(engine.masterAnalyser),

    /**
     * Frequency (Hz) of the tone near `expectedHz` in `seconds` of master output, from the phase slope
     * of the complex-demodulated signal (accurate to ~0.001 % over a second; immune to the analyser's
     * bin quantisation).
     */
    toneHz: async (expectedHz: number, seconds: number) => {
      const rec = await tapRecord(seconds + 0.1, async () => {
        await sleep(seconds * 1000);
      });
      const sr = ctx.sampleRate;
      const x = rec.samples;
      const block = Math.round(sr / 20);
      const w = (2 * Math.PI * expectedHz) / sr;
      const phases: number[] = [];
      for (let b = 0; (b + 1) * block <= x.length; b++) {
        let re = 0, im = 0;
        for (let i = b * block; i < (b + 1) * block; i++) {
          re += x[i] * Math.cos(w * i);
          im -= x[i] * Math.sin(w * i);
        }
        phases.push(Math.atan2(im, re));
      }
      for (let i = 1; i < phases.length; i++) phases[i] = phases[i - 1] + wrapPi(phases[i] - phases[i - 1]);
      const n = phases.length;
      const ts = phases.map((_, i) => ((i + 0.5) * block) / sr);
      const mt = ts.reduce((a, b) => a + b, 0) / n;
      const mp = phases.reduce((a, b) => a + b, 0) / n;
      let num = 0, den = 0;
      for (let i = 0; i < n; i++) {
        num += (ts[i] - mt) * (phases[i] - mp);
        den += (ts[i] - mt) * (ts[i] - mt);
      }
      return expectedHz + num / den / (2 * Math.PI);
    },

    /**
     * Records the master for `seconds` and reports dropouts: runs of near-silence (|x| < 1e-4)
     * longer than 2 ms, and the worst 3 ms burst of > 6 kHz energy relative to the signal (dB).
     */
    glitchScan: async (seconds: number) => {
      const rec = await tapRecord(seconds + 0.1, async () => {
        await sleep(seconds * 1000);
      });
      const sr = ctx.sampleRate;
      const x = rec.samples;
      let run = 0;
      let gaps = 0;
      for (let i = 0; i < x.length; i++) {
        if (Math.abs(x[i]) < 1e-4) {
          run++;
          if (run === Math.round(0.002 * sr)) gaps++;
        } else run = 0;
      }
      const hp = new Float32Array(x.length);
      const w = (2 * Math.PI * 6000) / sr, cw = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
      const b0 = (1 + cw) / 2 / a0, b1 = -(1 + cw) / a0, b2 = b0, a1 = (-2 * cw) / a0, a2 = (1 - al) / a0;
      for (const src of [x, hp]) {
        let z1 = 0, z2 = 0;
        for (let i = 0; i < src.length; i++) { const v = src[i]; const o = b0 * v + z1; z1 = b1 * v - a1 * o + z2; z2 = b2 * v - a2 * o; hp[i] = o; }
      }
      const total = rmsOf(x);
      const win = Math.round(0.003 * sr);
      let worst = 0;
      // skip the high-pass filter's own start-up transient
      for (let i = Math.round(0.05 * sr); i + win < hp.length; i += win) worst = Math.max(worst, rmsOf(hp, i, i + win));
      return { gaps, hfDb: 20 * Math.log10(worst / total), rms: total };
    },

    /** Records `seconds` of master output (render-time stamped) for offline inspection. */
    record: (seconds: number) => tapRecord(seconds + 0.1, async () => { await sleep(seconds * 1000); }),

    analyzeClicks: async (bpm: number, firstBeat: number, seconds: number) => {
      const at: number[] = [];
      for (let t = firstBeat; t < seconds; t += 60 / bpm) at.push(t);
      const r = await analyzeTrack(stereo(ctx, clicksData(ctx.sampleRate, seconds, at)));
      return { analysis: r.analysis, waveformLength: r.waveform.length, binsPerSecond: r.waveform.binsPerSecond };
    },

    drift: () => engine.decks.A.debugDrift(engine.latency.total, engine.latency.output),
  };
  return { engine, api };
}

declare global {
  interface Window {
    __harness?: Awaited<ReturnType<typeof boot>>['api'];
    __harnessReady?: Promise<void>;
  }
}

window.__harnessReady = boot().then(
  ({ api }) => {
    window.__harness = api;
    status.textContent = 'ready';
  },
  (e: unknown) => {
    status.textContent = `boot failed: ${e instanceof Error ? e.stack : String(e)}`;
    throw e;
  },
);

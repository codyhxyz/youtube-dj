// Test hooks (only installed when window.ytdj.isTest). Lets e2e tests drive the real engine with
// generated signals and read back what comes out of the master bus.
import type { DeckId } from '@shared/types';
import type { AudioEngine } from './api';

export interface YtdjTestHooks {
  engine: AudioEngine;
  /** Loads a stereo sine (amplitude 0.5) into a deck. */
  loadSine(deck: DeckId, hz: number, seconds: number): Promise<void>;
  loadBuffer(deck: DeckId, buffer: AudioBuffer): Promise<void>;
  /** Strongest frequency (Hz) in the master output, from the master analyser FFT with peak interpolation. */
  dominantFrequency(): number;
  /** RMS of the last masterAnalyser.fftSize samples of master output. */
  masterRms(): number;
}

declare global {
  interface Window {
    __ytdjTest?: YtdjTestHooks;
  }
}

/** Interpolated spectral peak (Hz) of an AnalyserNode, ignoring everything below minHz. */
export function analyserPeakHz(an: AnalyserNode, minHz = 20): number {
  const bins = new Float32Array(an.frequencyBinCount);
  an.getFloatFrequencyData(bins);
  const binHz = an.context.sampleRate / an.fftSize;
  let k = -1;
  for (let i = Math.max(1, Math.ceil(minHz / binHz)); i < bins.length - 1; i++) {
    if (k < 0 || bins[i] > bins[k]) k = i;
  }
  if (k < 0 || !Number.isFinite(bins[k])) throw new Error('Master output is silent; no dominant frequency');
  // Parabolic fit on the dB values (log magnitude): near-exact for the analyser's Blackman window.
  const a = bins[k - 1];
  const b = bins[k];
  const c = bins[k + 1];
  const denom = a - 2 * b + c;
  const delta = denom === 0 ? 0 : (0.5 * (a - c)) / denom;
  return (k + delta) * binHz;
}

export function analyserRms(an: AnalyserNode): number {
  const buf = new Float32Array(an.fftSize);
  an.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}

export function installTestHooks(engine: AudioEngine): void {
  const ctx = engine.context;
  const load = (deck: DeckId, trackId: string, buffer: AudioBuffer) =>
    engine.decks[deck].load(trackId, buffer, { analysis: null, hotCues: [], cuePointSec: 0 });

  window.__ytdjTest = {
    engine,
    loadSine(deck, hz, seconds) {
      const sr = ctx.sampleRate;
      const length = Math.round(seconds * sr);
      const buffer = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: sr });
      const data = new Float32Array(length);
      const w = (2 * Math.PI * hz) / sr;
      for (let i = 0; i < length; i++) data[i] = 0.5 * Math.sin(w * i);
      buffer.copyToChannel(data, 0);
      buffer.copyToChannel(data, 1);
      return load(deck, `test:sine:${hz}`, buffer);
    },
    loadBuffer(deck, buffer) {
      return load(deck, 'test:buffer', buffer);
    },
    dominantFrequency() {
      return analyserPeakHz(engine.masterAnalyser);
    },
    masterRms() {
      return analyserRms(engine.masterAnalyser);
    },
  };
}

// The full analysis pipeline over raw channel data. Runs in the worker (worker.ts) and in vitest.
import type { TrackAnalysis, WaveformData } from '@shared/types';
import { ANALYSIS_VERSION, type AnalyzeOptions, type AnalyzeResult } from './api';
import { decimate, mixToMono } from './dsp';
import { detectKey } from './key';
import { estimateBeatGrid, onsetEnvelope } from './tempo';
import { computeWaveform } from './waveform';

/** Onset detection runs at ~12 kHz, key detection at ~6 kHz. */
const ONSET_RATE = 12000;
const KEY_RATE = 6000;

export function analyzeChannels(
  channels: Float32Array[],
  sampleRate: number,
  opts: AnalyzeOptions = {},
  onWaveform?: (w: WaveformData) => void,
): AnalyzeResult {
  const mono = mixToMono(channels);
  const waveform = computeWaveform(channels, mono, sampleRate);
  onWaveform?.(waveform);
  if (opts.waveformOnly) return { waveform, analysis: null };

  const d1 = decimate(mono, sampleRate, Math.max(1, Math.round(sampleRate / ONSET_RATE)));
  const grid = estimateBeatGrid(onsetEnvelope(d1.data, d1.sampleRate));
  const d2 = decimate(d1.data, d1.sampleRate, Math.max(1, Math.round(d1.sampleRate / KEY_RATE)));
  const key = detectKey(d2.data, d2.sampleRate);

  const analysis: TrackAnalysis = {
    version: ANALYSIS_VERSION,
    bpm: grid ? Math.round(grid.bpm * 1000) / 1000 : null,
    firstBeatSec: grid ? Math.round(grid.firstBeatSec * 10000) / 10000 : null,
    key: key ? key.key : null,
  };
  return { waveform, analysis };
}

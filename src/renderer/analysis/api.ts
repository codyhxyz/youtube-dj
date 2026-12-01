// Analysis contract. Implementation runs in a Web Worker (src/renderer/analysis/worker.ts). See spec.md §5.3.
import type { TrackAnalysis, WaveformData } from '@shared/types';

export const ANALYSIS_VERSION = 1;

export interface AnalyzeOptions {
  /** Skip bpm/key (already have a persisted analysis with the current version). */
  waveformOnly?: boolean;
}

export interface AnalyzeResult {
  waveform: WaveformData;
  /** null when waveformOnly. */
  analysis: TrackAnalysis | null;
}

/**
 * Runs analysis off the main thread. Implemented in ./index.ts as:
 *   export function analyzeTrack(buffer: AudioBuffer, opts?: AnalyzeOptions): Promise<AnalyzeResult>
 * The waveform resolves fast; callers that want it early can use analyzeTrackProgressive.
 */
export type AnalyzeTrack = (buffer: AudioBuffer, opts?: AnalyzeOptions) => Promise<AnalyzeResult>;

/** Calls onWaveform as soon as peaks are ready, resolves with full result after bpm/key. */
export type AnalyzeTrackProgressive = (
  buffer: AudioBuffer,
  onWaveform: (w: WaveformData) => void,
  opts?: AnalyzeOptions,
) => Promise<AnalyzeResult>;

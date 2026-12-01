// Analysis worker. Receives channel data (transferred), posts the waveform as soon as it's ready,
// then the full result. Errors are posted back with the real message.
import type { WaveformData } from '@shared/types';
import type { AnalyzeOptions, AnalyzeResult } from './api';
import { analyzeChannels } from './analyze';

export interface AnalyzeRequest {
  channels: Float32Array[];
  sampleRate: number;
  opts: AnalyzeOptions;
}

export type AnalyzeMessage =
  | { type: 'waveform'; waveform: WaveformData }
  | { type: 'done'; result: AnalyzeResult }
  | { type: 'error'; message: string };

const post = (m: AnalyzeMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

const waveformTransfer = (w: WaveformData): Transferable[] => [w.peak.buffer, w.low.buffer, w.mid.buffer, w.high.buffer];

self.onmessage = (e: MessageEvent<AnalyzeRequest>) => {
  const { channels, sampleRate, opts } = e.data;
  try {
    const result = analyzeChannels(channels, sampleRate, opts, (waveform) => {
      // Copies for the early message; the originals go out with the final result.
      const copy: WaveformData = { ...waveform, peak: waveform.peak.slice(), low: waveform.low.slice(), mid: waveform.mid.slice(), high: waveform.high.slice() };
      post({ type: 'waveform', waveform: copy }, waveformTransfer(copy));
    });
    post({ type: 'done', result }, waveformTransfer(result.waveform));
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) });
  }
};

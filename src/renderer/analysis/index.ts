// Main-thread side of track analysis: ships the decoded channels to a module worker (one per
// analysis, so two decks can analyse at once) and relays its results.
import type { WaveformData } from '@shared/types';
import type { AnalyzeOptions, AnalyzeResult, AnalyzeTrack, AnalyzeTrackProgressive } from './api';
import type { AnalyzeMessage, AnalyzeRequest } from './worker';

export const analyzeTrackProgressive: AnalyzeTrackProgressive = (buffer, onWaveform, opts = {}) =>
  new Promise<AnalyzeResult>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'ytdj-analysis' });
    const finish = () => worker.terminate();
    worker.onmessage = (e: MessageEvent<AnalyzeMessage>) => {
      const m = e.data;
      if (m.type === 'waveform') {
        onWaveform(m.waveform);
      } else if (m.type === 'done') {
        finish();
        resolve(m.result);
      } else {
        finish();
        reject(new Error(`Track analysis failed: ${m.message}`));
      }
    };
    worker.onerror = (e) => {
      finish();
      reject(new Error(`Track analysis worker crashed: ${e.message || 'failed to load worker script'}`));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error('Track analysis worker sent a message that could not be deserialised'));
    };
    // Copies of the channel data (the AudioBuffer stays playable), transferred rather than cloned.
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const ch = new Float32Array(buffer.length);
      buffer.copyFromChannel(ch, c);
      channels.push(ch);
    }
    const req: AnalyzeRequest = { channels, sampleRate: buffer.sampleRate, opts };
    worker.postMessage(req, channels.map((c) => c.buffer));
  });

export const analyzeTrack: AnalyzeTrack = (buffer: AudioBuffer, opts?: AnalyzeOptions) =>
  analyzeTrackProgressive(buffer, (_w: WaveformData) => undefined, opts);

// The production wiring: real engine, real analysis worker, real preload bridge.
// Any missing piece throws, and boot shows the error. Nothing is substituted.
import { analyzeTrackProgressive } from '../analysis/index';
import { createAudioEngine } from '../audio/index';
import { installTestHooks } from '../audio/test-hooks';
import type { Services } from './services';

export async function createRealServices(): Promise<Services> {
  const ytdj = window.ytdj;
  if (!ytdj) throw new Error('window.ytdj is missing: the preload script did not load.');
  const engine = await createAudioEngine();
  return {
    engine,
    ytdj,
    analyze: analyzeTrackProgressive,
    installTestHooks: ytdj.isTest ? installTestHooks : null,
    mock: false,
  };
}

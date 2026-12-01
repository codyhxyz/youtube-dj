// The runtime services the UI talks to. Set exactly once at boot: the real modules in the app,
// or the dev mocks when the dev server is opened with ?mock=1. There is no fallback between them.
import type { YtdjApi } from '@shared/ipc';
import type { AnalyzeTrackProgressive } from '../analysis/api';
import type { AudioEngine } from '../audio/api';

export interface Services {
  engine: AudioEngine;
  ytdj: YtdjApi;
  analyze: AnalyzeTrackProgressive;
  /** Called once after boot when ytdj.isTest is true. */
  installTestHooks: ((engine: AudioEngine) => void) | null;
  /** True only for the ?mock=1 dev harness. */
  mock: boolean;
}

let current: Services | null = null;

export function setServices(s: Services): void {
  if (current) throw new Error('Services were already set');
  current = s;
}

export function services(): Services {
  if (!current) throw new Error('Services used before boot finished');
  return current;
}

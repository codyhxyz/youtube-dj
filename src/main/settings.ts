// userData/settings.json. See spec §4.3.
import type { Settings } from '@shared/types';
import { readJson, writeJsonAtomic } from './jsonfile';

export const DEFAULT_SETTINGS: Settings = {
  view: 'essentials',
  mainOutputDeviceId: 'default',
  cueOutputDeviceId: null,
  tempoRange: 16,
  keyLockDefault: true,
  quantize: true,
  crossfaderCurve: 'smooth',
  midiMappings: {},
};

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

function pick(patch: Partial<Settings>): Partial<Settings> {
  const out: Partial<Settings> = {};
  for (const k of KEYS) if (k in patch && patch[k] !== undefined) (out as Record<string, unknown>)[k] = patch[k];
  return out;
}

export class SettingsStore {
  private current: Settings | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  private serial<T>(fn: (s: Settings) => Promise<T> | T): Promise<T> {
    const next = this.queue.then(async () => {
      if (!this.current) {
        const stored = (await readJson<Partial<Settings>>(this.file)) ?? {};
        this.current = { ...DEFAULT_SETTINGS, ...pick(stored) };
      }
      return fn(this.current);
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  get(): Promise<Settings> {
    return this.serial((s) => structuredClone(s));
  }

  set(patch: Partial<Settings>): Promise<Settings> {
    return this.serial(async (s) => {
      const next = { ...s, ...pick(patch) };
      await writeJsonAtomic(this.file, next);
      this.current = next;
      return structuredClone(next);
    });
  }
}

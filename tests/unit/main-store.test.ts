import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Library } from '../../src/main/library';
import { DEFAULT_SETTINGS, SettingsStore } from '../../src/main/settings';
import type { TrackMeta } from '../../src/shared/types';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ytdj-store-'));
});

const meta: TrackMeta = {
  id: 'FGBhQbmPwH8',
  title: 'One More Time',
  channel: 'Daft Punk',
  durationSec: 320,
  thumbnailUrl: null,
  url: 'https://www.youtube.com/watch?v=FGBhQbmPwH8',
};

describe('SettingsStore', () => {
  it('returns defaults, persists patches atomically', async () => {
    const file = join(dir, 'settings.json');
    const s = new SettingsStore(file);
    expect(await s.get()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({
      mainOutputDeviceId: 'default',
      tempoRange: 16,
      keyLockDefault: true,
      quantize: true,
      crossfaderCurve: 'smooth',
    });
    await s.set({ tempoRange: 50, bogus: 1 } as never);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ ...DEFAULT_SETTINGS, tempoRange: 50 });
    expect(await new SettingsStore(file).get()).toEqual({ ...DEFAULT_SETTINGS, tempoRange: 50 });
    expect((await readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses to silently reset corrupt settings', async () => {
    const file = join(dir, 'settings.json');
    await writeFile(file, '{not json');
    await expect(new SettingsStore(file).get()).rejects.toThrow(/not valid JSON/);
  });
});

describe('Library', () => {
  it('adds, patches, lists, and removes (deleting the cached file)', async () => {
    const cache = join(dir, 'cache');
    await import('node:fs/promises').then((fs) => fs.mkdir(cache));
    await writeFile(join(cache, 'FGBhQbmPwH8.webm'), 'abc');
    const lib = new Library(join(dir, 'library.json'), cache);

    const added = await lib.addDownloaded(meta, 'FGBhQbmPwH8.webm', 3);
    expect(added).toMatchObject({ id: meta.id, fileName: 'FGBhQbmPwH8.webm', bytes: 3, hotCues: [], cuePointSec: 0, analysis: null });

    const analysis = { version: 1, bpm: 123, firstBeatSec: 0.1, key: null };
    await lib.update(meta.id, { analysis, hotCues: [{ index: 0, timeSec: 1 }] });
    // Re-adding (e.g. a re-download) keeps user data.
    const readded = await lib.addDownloaded(meta, 'FGBhQbmPwH8.webm', 3);
    expect(readded.analysis).toEqual(analysis);
    expect(readded.addedAt).toBe(added.addedAt);

    const reloaded = new Library(join(dir, 'library.json'), cache);
    expect((await reloaded.list()).map((t) => t.id)).toEqual([meta.id]);

    await reloaded.remove(meta.id);
    expect(await readdir(cache)).toEqual([]);
    expect(await new Library(join(dir, 'library.json'), cache).list()).toEqual([]);
    await expect(reloaded.update(meta.id, { cuePointSec: 1 })).rejects.toThrow(/not in the library/);
  });
});

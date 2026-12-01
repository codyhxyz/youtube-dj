// userData/library.json: id → CachedTrack. See spec §4.3.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { CachedTrack, TrackMeta, TrackPatch } from '@shared/types';
import { readJson, writeJsonAtomic } from './jsonfile';

type LibraryFile = Record<string, CachedTrack>;

export class Library {
  private tracks: Map<string, CachedTrack> | null = null;
  /** Serializes load + mutations + writes. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly cacheDir: string,
  ) {}

  private serial<T>(fn: (tracks: Map<string, CachedTrack>) => Promise<T> | T): Promise<T> {
    const next = this.queue.then(async () => {
      if (!this.tracks) {
        const data = (await readJson<LibraryFile>(this.file)) ?? {};
        this.tracks = new Map(Object.entries(data));
      }
      return fn(this.tracks);
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  private save(tracks: Map<string, CachedTrack>): Promise<void> {
    return writeJsonAtomic(this.file, Object.fromEntries(tracks));
  }

  filePath(track: Pick<CachedTrack, 'fileName'>): string {
    return join(this.cacheDir, track.fileName);
  }

  list(): Promise<CachedTrack[]> {
    return this.serial((t) => [...t.values()].sort((a, b) => b.addedAt - a.addedAt));
  }

  get(id: string): Promise<CachedTrack | null> {
    return this.serial((t) => t.get(id) ?? null);
  }

  /** Record a finished download. Keeps analysis, cues and addedAt of an existing entry. */
  addDownloaded(meta: TrackMeta, fileName: string, bytes: number): Promise<CachedTrack> {
    return this.serial(async (t) => {
      const prev = t.get(meta.id);
      const track: CachedTrack = {
        id: meta.id,
        title: meta.title,
        channel: meta.channel,
        durationSec: meta.durationSec,
        thumbnailUrl: meta.thumbnailUrl,
        url: meta.url,
        fileName,
        bytes,
        addedAt: prev?.addedAt ?? Date.now(),
        lastPlayedAt: prev?.lastPlayedAt ?? null,
        analysis: prev?.analysis ?? null,
        hotCues: prev?.hotCues ?? [],
        cuePointSec: prev?.cuePointSec ?? 0,
      };
      t.set(meta.id, track);
      await this.save(t);
      return track;
    });
  }

  update(id: string, patch: TrackPatch): Promise<CachedTrack> {
    return this.serial(async (t) => {
      const prev = t.get(id);
      if (!prev) throw new Error(`Track ${id} is not in the library`);
      const next: CachedTrack = { ...prev };
      if ('analysis' in patch) next.analysis = patch.analysis ?? null;
      if ('hotCues' in patch) next.hotCues = patch.hotCues ?? [];
      if ('cuePointSec' in patch) next.cuePointSec = patch.cuePointSec ?? 0;
      if ('lastPlayedAt' in patch) next.lastPlayedAt = patch.lastPlayedAt ?? null;
      t.set(id, next);
      await this.save(t);
      return next;
    });
  }

  /** Removes the entry and deletes its cached audio file. */
  remove(id: string): Promise<void> {
    return this.serial(async (t) => {
      const prev = t.get(id);
      if (!prev) throw new Error(`Track ${id} is not in the library`);
      await rm(this.filePath(prev), { force: true });
      t.delete(id);
      await this.save(t);
    });
  }
}

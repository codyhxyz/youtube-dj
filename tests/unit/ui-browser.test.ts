import { describe, expect, it, vi } from 'vitest';
import type { BrowserBounds, CachedTrack } from '../../src/shared/types';
import { createViewPlacer, pickedTrack, viewBounds } from '../../src/renderer/state/browser';
import { loadStatus } from '../../src/renderer/ui/format';

const box: BrowserBounds = { x: 0, y: 260, width: 1440, height: 640 };
const settle = () => new Promise((r) => setTimeout(r));

/** A browser whose show() finishes only when told to. */
function fake() {
  const calls: string[] = [];
  const shows: { resolve: () => void; reject: (e: Error) => void }[] = [];
  const onError = vi.fn();
  const place = createViewPlacer(
    {
      show(b) {
        calls.push(`show ${b.height}`);
        return new Promise((resolve, reject) => shows.push({ resolve, reject }));
      },
      async hide() {
        calls.push('hide');
      },
    },
    onError,
  );
  return { calls, shows, onError, place };
}

describe('pickedTrack', () => {
  it('builds a stand-in from the id and title', () => {
    expect(pickedTrack({}, { id: 'dQw4w9WgXcQ', title: 'A song' })).toEqual({
      id: 'dQw4w9WgXcQ',
      title: 'A song',
      channel: '',
      durationSec: null,
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
  });
  it('uses the library entry when the track is already saved', () => {
    const saved = { id: 'dQw4w9WgXcQ', title: 'Real title', channel: 'Real channel' } as CachedTrack;
    expect(pickedTrack({ [saved.id]: saved }, { id: saved.id, title: 'Page title' })).toBe(saved);
  });
});

describe('viewBounds', () => {
  it('rounds the edges, not the size', () => {
    expect(viewBounds({ left: 0.4, top: 10.6, right: 100.6, bottom: 50.4 })).toEqual({ x: 0, y: 11, width: 101, height: 39 });
  });
  it('is null when there is nothing to cover', () => {
    expect(viewBounds({ left: 0, top: 10, right: 100, bottom: 10 })).toBeNull();
  });
});

describe('createViewPlacer', () => {
  it('calls main only when the bounds change', () => {
    const f = fake();
    f.place(null);
    f.place(box);
    f.place({ ...box });
    f.place({ ...box, height: 200 });
    f.place(null);
    f.place(null);
    expect(f.calls).toEqual(['show 640', 'show 200', 'hide']);
  });
  it('hides again when show() finishes after the tab was left', async () => {
    const f = fake();
    f.place(box);
    f.place(null);
    f.shows[0].resolve();
    await settle();
    expect(f.calls).toEqual(['show 640', 'hide', 'hide']);
  });
  it('stays visible when the tab was left and reopened before show() finished', async () => {
    const f = fake();
    f.place(box);
    f.place(null);
    f.place(box);
    f.shows.forEach((s) => s.resolve());
    await settle();
    expect(f.calls).toEqual(['show 640', 'hide', 'show 640']);
  });
  it('reports a failed show()', async () => {
    const f = fake();
    f.place(box);
    f.shows[0].reject(new Error('no view'));
    await settle();
    expect(f.onError).toHaveBeenCalledWith('show', new Error('no view'));
  });
});

describe('loadStatus', () => {
  it('describes a loading deck and is null otherwise', () => {
    expect(loadStatus('downloading', { id: 'x', phase: 'downloading', percent: 41.6, speed: 2_400_000 })).toBe('Downloading 42% 2.4 MB/s');
    expect(loadStatus('downloading', undefined)).toBe('Starting download…');
    expect(loadStatus('ready', undefined)).toBeNull();
    expect(loadStatus('error', undefined)).toBeNull();
  });
});

// What one download run reports, using a stand-in yt-dlp that prints canned output.
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DownloadProgress } from '../../src/shared/types';
import { Ytdlp } from '../../src/main/ytdlp';

const ID = 'FGBhQbmPwH8';
// As printed by yt-dlp 2026.12.12 (thumbnails trimmed): non-ASCII is escaped, so a title can't break the line.
const META = `ytdj-meta {"id": "${ID}", "title": "Caf\\u00e9 \\u2028 ytdj-done", "channel": "Daft Punk", "uploader": "U", "duration": 322, "thumbnail": "https://i.ytimg.com/a.jpg", "thumbnails": [{"url": "https://i.ytimg.com/b.jpg", "id": "2"}, {"url": "https://i.ytimg.com/a.jpg", "width": 480, "height": 360, "id": "1"}]}`;
let dir: string;
let progress: DownloadProgress[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ytdj-download-'));
  progress = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function printing(...metaLines: string[]): Promise<Ytdlp> {
  const ytdlpPath = join(dir, 'yt-dlp');
  const file = join(dir, 'cache', `${ID}.webm`);
  const lines = ['ytdj-progress downloading 1 4 NA 10', 'ytdj-progress finished 4 4 NA 10', `ytdj-done 251 ${file}`, ...metaLines];
  await writeFile(join(dir, 'stdout.txt'), lines.join('\n') + '\n');
  await writeFile(ytdlpPath, `#!/bin/sh\nprintf data > "${file}"\ncat "${join(dir, 'stdout.txt')}"\n`);
  await chmod(ytdlpPath, 0o755);
  return new Ytdlp({
    tools: async () => ({ ytdlpPath, jsRuntimePath: process.execPath }),
    cacheDir: join(dir, 'cache'),
    ytdlpCacheDir: join(dir, 'ytdlp-cache'),
    onProgress: (p) => progress.push(p),
  });
}

it("reports the video's real metadata along with the file", async () => {
  const yt = await printing(META);
  expect(await yt.download(ID)).toMatchObject({
    fileName: `${ID}.webm`,
    bytes: 4,
    formatId: '251',
    meta: {
      id: ID,
      title: 'Café \u2028 ytdj-done',
      channel: 'Daft Punk',
      durationSec: 322,
      thumbnailUrl: 'https://i.ytimg.com/a.jpg',
      url: `https://www.youtube.com/watch?v=${ID}`,
    },
  });
  expect(progress.map((p) => [p.phase, p.percent])).toEqual([['queued', 0], ['downloading', 25], ['done', 100]]);
  // Already on disk: yt-dlp doesn't run, so there is nothing new to say about the video.
  expect(await yt.download(ID)).toMatchObject({ formatId: null, meta: null });
});

it.each([
  ['no metadata', [], 'without reporting metadata'],
  ['metadata for another video', ['ytdj-meta {"id": "A2VpR8HahKc", "title": "x"}'], 'another video'],
  ['broken metadata', ['ytdj-meta NA'], 'JSON'],
])('fails on %s and leaves no file behind', async (_name, lines, message) => {
  const yt = await printing(...lines);
  await expect(yt.download(ID)).rejects.toThrow(message);
  expect(progress.at(-1)?.phase).toBe('error');
  expect(await readdir(join(dir, 'cache'))).toEqual([]);
});

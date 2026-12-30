import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DownloadProgress } from '../../src/shared/types';
import { BOT_CHECK_MESSAGE } from '../../src/main/parse';
import { Ytdlp } from '../../src/main/ytdlp';

const ID = 'FGBhQbmPwH8';
const BOT =
  `ERROR: [youtube] ${ID}: Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ`;
let dir: string;
let progress: DownloadProgress[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ytdj-errors-'));
  progress = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** A stand-in yt-dlp that prints `stderr` and exits 1. */
async function failingWith(stderr: string): Promise<Ytdlp> {
  const ytdlpPath = join(dir, 'yt-dlp');
  await writeFile(join(dir, 'stderr.txt'), stderr);
  await writeFile(ytdlpPath, `#!/bin/sh\ncat "${join(dir, 'stderr.txt')}" >&2\nexit 1\n`);
  await chmod(ytdlpPath, 0o755);
  return new Ytdlp({
    tools: async () => ({ ytdlpPath, jsRuntimePath: process.execPath }),
    cacheDir: join(dir, 'cache'),
    ytdlpCacheDir: join(dir, 'ytdlp-cache'),
    onProgress: (p) => progress.push(p),
  });
}

it("explains YouTube's bot check in plain words, and logs the original", async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const yt = await failingWith(BOT);
  await expect(yt.download(ID)).rejects.toThrow(BOT_CHECK_MESSAGE);
  expect(progress.at(-1)).toMatchObject({ phase: 'error', error: BOT_CHECK_MESSAGE });
  await expect(yt.search('daft punk')).rejects.toThrow(BOT_CHECK_MESSAGE);
  expect(warn.mock.calls.flat().join()).toContain(BOT);
  warn.mockRestore();
});

it('passes every other yt-dlp error through unchanged', async () => {
  const yt = await failingWith(`ERROR: [youtube] ${ID}: Video unavailable`);
  await expect(yt.download(ID)).rejects.toThrow('Video unavailable');
});

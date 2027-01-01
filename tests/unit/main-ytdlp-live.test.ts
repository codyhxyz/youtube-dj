// Live integration check of the main-process yt-dlp layer against real GitHub + YouTube, outside
// Electron. Runs on every `npm test` (downloads ~37 MB): YouTube changes are exactly what breaks this app.
import electronPath from 'electron';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DownloadProgress } from '../../src/shared/types';
import { Binaries } from '../../src/main/binaries';
import { challengeFailureLines } from '../../src/main/parse';
import { run } from '../../src/main/proc';
import { Ytdlp, ytdlpBaseArgs } from '../../src/main/ytdlp';

describe('yt-dlp layer against real YouTube', () => {
  it('installs yt-dlp, searches, resolves a playlist, downloads 251/140 with no challenge warnings', { timeout: 300_000 }, async () => {
    const userData = await mkdtemp(join(tmpdir(), 'ytdj-live-'));
    const jsRuntime = electronPath as unknown as string;
    const binaries = new Binaries(join(userData, 'bin'), jsRuntime);
    const tools = await binaries.ready();
    const status = binaries.getStatus();
    console.log('ToolStatus:', JSON.stringify(status));
    expect(status.ready).toBe(true);
    expect(status.ytdlp.version).toMatch(/^\d{4}\.\d{2}\.\d{2}/);
    expect(status.jsRuntime.version).toMatch(/^v\d+\./);

    const progress: DownloadProgress[] = [];
    const ytdlpCacheDir = join(userData, 'yt-dlp-cache');
    const y = new Ytdlp({ tools: () => binaries.ready(), cacheDir: join(userData, 'cache'), ytdlpCacheDir, onProgress: (p) => progress.push(p) });

    const results = await y.search('daft punk one more time', 10);
    console.log('search:', results.slice(0, 3).map((r) => `${r.id} ${r.title} [${r.channel}, ${r.durationSec}s]`));
    expect(results.length).toBeGreaterThan(3);
    expect(results.some((r) => /one more time/i.test(r.title))).toBe(true);

    const playlist = await y.resolve('https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');
    console.log('playlist entries:', playlist.length, playlist[0]);
    expect(playlist.length).toBeGreaterThan(10);

    const single = await y.resolve('https://youtu.be/FGBhQbmPwH8?si=x');
    expect(single).toHaveLength(1);
    expect(single[0].title).toMatch(/one more time/i);

    const id = results[0].id;
    const [a, b] = await Promise.all([y.download(id), y.download(id)]); // shared process
    console.log('download:', a.fileName, a.bytes, 'format', a.formatId, 'stderr:', JSON.stringify(a.stderr));
    expect(b).toBe(a);
    expect(['251', '140']).toContain(a.formatId);
    console.log('metadata from the download run:', a.meta);
    expect(a.meta).toMatchObject({ id, title: results[0].title, channel: results[0].channel });
    expect(a.meta!.durationSec).toBeGreaterThan(60);
    expect(a.meta!.thumbnailUrl).toMatch(/^https:/);
    expect(challengeFailureLines(a.stderr)).toEqual([]);
    expect(a.stderr.trim()).toBe('');
    expect((await stat(join(userData, 'cache', a.fileName))).size).toBe(a.bytes);
    expect(progress.filter((p) => p.id === id).map((p) => p.phase)).toEqual(expect.arrayContaining(['queued', 'downloading', 'done']));

    const again = await y.download(id); // idempotent
    expect(again).toMatchObject({ fileName: a.fileName, bytes: a.bytes, formatId: null });

    // Verbose proof that challenges are solved by our runtime (fresh yt-dlp cache, nothing memoized).
    const verbose = await run(tools.ytdlpPath, [
      ...ytdlpBaseArgs(tools, join(userData, 'yt-dlp-cache-verbose')),
      '-v',
      '-s',
      '-f',
      '251/140/bestaudio',
      '--print',
      'format_id',
      `https://www.youtube.com/watch?v=${id}`,
    ]);
    const jscLines = verbose.stderr.split('\n').filter((l) => /jsc|JS runtimes|yt_dlp_ejs/.test(l));
    console.log('verbose jsc lines:\n' + jscLines.join('\n'));
    expect(verbose.stderr).toMatch(/\[jsc:node\]/);
    expect(challengeFailureLines(verbose.stderr)).toEqual([]);
    expect(verbose.stderr).not.toMatch(/^WARNING:/m);
    expect(['251', '140']).toContain(verbose.stdout.trim());
  });
});

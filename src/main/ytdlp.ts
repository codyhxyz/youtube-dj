// yt-dlp operations: search, resolve, download. See spec §4.2. No Electron imports (usable from tests).
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import type { DownloadProgress, TrackMeta } from '@shared/types';
import type { ToolPaths } from './binaries';
import {
  AUDIO_CONTENT_TYPES,
  BOT_CHECK_MESSAGE,
  DONE_TEMPLATE,
  META_TEMPLATE,
  PROGRESS_TEMPLATE,
  challengeFailureLines,
  isBotCheck,
  isVideoId,
  mapInfoJson,
  parseDoneLine,
  parseMetaOutput,
  parseProgressLine,
  parseYoutubeInput,
  playlistUrl,
  watchUrl,
  type YtEntry,
} from './parse';
import { run, type RunResult } from './proc';

export interface YtdlpOptions {
  /** Resolves to runnable tool paths, or rejects with why not (Binaries.ready). */
  tools: () => Promise<ToolPaths>;
  /** userData/cache — downloaded audio lives here as <id>.<ext>. */
  cacheDir: string;
  /** yt-dlp's own cache (player JS, challenge results). */
  ytdlpCacheDir: string;
  onProgress?: (p: DownloadProgress) => void;
}

export interface DownloadResult {
  id: string;
  fileName: string;
  bytes: number;
  /** yt-dlp format id that was downloaded; null when it was already cached. */
  formatId: string | null;
  /** The video's real metadata; null when it was already cached, since yt-dlp didn't run. */
  meta: TrackMeta | null;
  /** Full stderr of the yt-dlp run ('' when cached). */
  stderr: string;
}

export const AUDIO_FORMAT = '251/140/bestaudio';

/**
 * Flags on every yt-dlp run: ignore user config, and solve YouTube's JS challenges with exactly
 * our runtime (the Electron binary as Node; toolEnv() sets ELECTRON_RUN_AS_NODE=1).
 */
export function ytdlpBaseArgs(tools: ToolPaths, ytdlpCacheDir: string): string[] {
  return ['--ignore-config', '--no-js-runtimes', '--js-runtimes', `node:${tools.jsRuntimePath}`, '--cache-dir', ytdlpCacheDir];
}

export class Ytdlp {
  private readonly inflight = new Map<string, Promise<DownloadResult>>();

  constructor(private readonly opts: YtdlpOptions) {}

  private async exec(args: string[], onLine?: (line: string) => void): Promise<RunResult> {
    const tools = await this.opts.tools();
    const res = await run(tools.ytdlpPath, [...ytdlpBaseArgs(tools, this.opts.ytdlpCacheDir), ...args], { onLine }).catch((e: Error) => {
      if (!isBotCheck(e.message)) throw e;
      console.warn(`[yt-dlp] ${args.at(-1)}:\n${e.message}`);
      throw new Error(BOT_CHECK_MESSAGE);
    });
    const failures = challengeFailureLines(res.stderr);
    if (failures.length) {
      throw new Error(`yt-dlp could not solve YouTube's JS challenges:\n${res.stderr.trim()}`);
    }
    if (res.stderr.trim()) console.warn(`[yt-dlp] ${args.at(-1)}:\n${res.stderr.trim()}`);
    return res;
  }

  private async infoJson(target: string): Promise<TrackMeta[]> {
    // -f keeps yt-dlp from wanting ffmpeg (its default selector merges video+audio).
    const { stdout } = await this.exec(['--flat-playlist', '-f', AUDIO_FORMAT, '-J', target]);
    return mapInfoJson(JSON.parse(stdout) as YtEntry);
  }

  async search(query: string, limit = 20): Promise<TrackMeta[]> {
    const q = query.trim();
    if (!q) throw new Error('Search query is empty');
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error(`Invalid search limit: ${limit}`);
    return this.infoJson(`ytsearch${limit}:${q}`);
  }

  async resolve(input: string): Promise<TrackMeta[]> {
    const parsed = parseYoutubeInput(input);
    if (!parsed) throw new Error(`Not a YouTube URL, playlist, or video id: "${input.trim()}"`);
    const tracks = await this.infoJson(parsed.kind === 'video' ? watchUrl(parsed.id) : playlistUrl(parsed.listId));
    if (!tracks.length) throw new Error(`yt-dlp found no videos for "${input.trim()}"`);
    return tracks;
  }

  /** The cached audio file for `id`, if one is fully downloaded. */
  async findCached(id: string): Promise<{ fileName: string; bytes: number } | null> {
    if (!isVideoId(id)) throw new Error(`Invalid YouTube video id: "${id}"`);
    let names: string[];
    try {
      names = await readdir(this.opts.cacheDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    for (const name of names) {
      const dot = name.lastIndexOf('.');
      if (name.slice(0, dot) === id && name.slice(dot + 1) in AUDIO_CONTENT_TYPES) {
        const s = await stat(join(this.opts.cacheDir, name));
        if (s.size > 0) return { fileName: name, bytes: s.size };
      }
    }
    return null;
  }

  /** Idempotent; concurrent calls for the same id share one yt-dlp process. */
  download(id: string): Promise<DownloadResult> {
    let p = this.inflight.get(id);
    if (!p) {
      p = this.doDownload(id).finally(() => this.inflight.delete(id));
      this.inflight.set(id, p);
    }
    return p;
  }

  private emit(p: DownloadProgress): void {
    this.opts.onProgress?.(p);
  }

  private async doDownload(id: string): Promise<DownloadResult> {
    const cached = await this.findCached(id);
    if (cached) {
      this.emit({ id, phase: 'done', percent: 100, speed: null });
      return { id, ...cached, formatId: null, meta: null, stderr: '' };
    }
    await mkdir(this.opts.cacheDir, { recursive: true });
    this.emit({ id, phase: 'queued', percent: 0, speed: null });
    let done: { formatId: string; filePath: string } | null = null;
    try {
      const res = await this.exec(
        [
          '--no-playlist',
          '-f',
          AUDIO_FORMAT,
          '-o',
          join(this.opts.cacheDir, '%(id)s.%(ext)s'),
          '--no-mtime',
          '--progress',
          '--newline',
          '--progress-template',
          PROGRESS_TEMPLATE,
          '--print',
          DONE_TEMPLATE,
          '--print',
          META_TEMPLATE,
          '--no-simulate',
          watchUrl(id),
        ],
        (line) => {
          const prog = parseProgressLine(line);
          if (prog && prog.status === 'downloading') {
            this.emit({ id, phase: 'downloading', percent: prog.percent ?? 0, speed: prog.speed });
          }
          done = parseDoneLine(line) ?? done;
        },
      );
      const finished = done as { formatId: string; filePath: string } | null;
      if (!finished) throw new Error(`yt-dlp finished without reporting a file for ${id}:\n${res.stderr.trim()}`);
      const filePath = resolvePath(finished.filePath);
      const fileName = basename(filePath);
      if (dirname(filePath) !== resolvePath(this.opts.cacheDir) || !fileName.startsWith(`${id}.`)) {
        throw new Error(`yt-dlp wrote an unexpected file: ${filePath}`);
      }
      if (!(fileName.slice(id.length + 1) in AUDIO_CONTENT_TYPES)) {
        await rm(filePath, { force: true });
        throw new Error(`yt-dlp downloaded an unsupported container (format ${finished.formatId}): ${fileName}`);
      }
      const meta = parseMetaOutput(res.stdout, id);
      const { size } = await stat(filePath);
      this.emit({ id, phase: 'done', percent: 100, speed: null });
      return { id, fileName, bytes: size, formatId: finished.formatId, meta, stderr: res.stderr };
    } catch (e) {
      // Never leave a file behind that a later call would treat as a good cached download.
      const written = done as { filePath: string } | null;
      if (written && dirname(resolvePath(written.filePath)) === resolvePath(this.opts.cacheDir)) {
        await rm(written.filePath, { force: true });
      }
      const message = e instanceof Error ? e.message : String(e);
      this.emit({ id, phase: 'error', percent: 0, speed: null, error: message });
      throw e;
    }
  }
}

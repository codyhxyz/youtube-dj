// Pure parsing helpers for the yt-dlp layer (no Electron, no I/O). Unit-tested in tests/unit/main-parse.test.ts.
import type { TrackMeta } from '@shared/types';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const LIST_ID = /^[A-Za-z0-9_-]{2,64}$/;

export function isVideoId(s: string): boolean {
  return VIDEO_ID.test(s);
}

export type YoutubeInput = { kind: 'video'; id: string } | { kind: 'playlist'; listId: string };

const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/**
 * Classify user input as a single video or a playlist. Returns null when it is not a YouTube
 * URL / id at all (the caller decides what that means; resolve() rejects).
 * A watch URL that carries both `v` and `list` is treated as the video (like yt-dlp --no-playlist).
 */
export function parseYoutubeInput(raw: string): YoutubeInput | null {
  const input = raw.trim();
  if (isVideoId(input)) return { kind: 'video', id: input };

  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  const segs = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    return segs[0] && isVideoId(segs[0]) ? { kind: 'video', id: segs[0] } : null;
  }
  if (!YT_HOSTS.has(host)) return null;

  const v = url.searchParams.get('v');
  const list = url.searchParams.get('list');
  const head = segs[0] ?? '';

  if (head === 'watch') {
    if (v && isVideoId(v)) return { kind: 'video', id: v };
    if (list && LIST_ID.test(list)) return { kind: 'playlist', listId: list };
    return null;
  }
  if (head === 'playlist') {
    return list && LIST_ID.test(list) ? { kind: 'playlist', listId: list } : null;
  }
  if (['shorts', 'live', 'embed', 'v', 'e'].includes(head)) {
    const id = segs[1];
    return id && isVideoId(id) ? { kind: 'video', id } : null;
  }
  return null;
}

export function watchUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

export function playlistUrl(listId: string): string {
  return `https://www.youtube.com/playlist?list=${listId}`;
}

// ---- progress ---------------------------------------------------------------------------------

/** The `--progress-template` we pass; parseProgressLine() reads it back. */
export const PROGRESS_PREFIX = 'ytdj-progress';
export const PROGRESS_TEMPLATE =
  `download:${PROGRESS_PREFIX} %(progress.status)s %(progress.downloaded_bytes)s ` +
  `%(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s`;
export const DONE_PREFIX = 'ytdj-done';
/** `--print after_move:…` template: format id, then the final path (which may contain spaces). */
export const DONE_TEMPLATE = `after_move:${DONE_PREFIX} %(format_id)s %(filepath)s`;
export const META_PREFIX = 'ytdj-meta';
/** `--print after_move:…` template: the YtEntry fields as JSON. yt-dlp escapes non-ASCII, so it is always one line. */
export const META_TEMPLATE = `after_move:${META_PREFIX} %(.{id,title,channel,uploader,duration,thumbnail,thumbnails})j`;

export interface ProgressLine {
  status: string;
  downloadedBytes: number | null;
  totalBytes: number | null;
  /** 0..100, null when the total is unknown. */
  percent: number | null;
  speed: number | null;
}

function num(s: string | undefined): number | null {
  if (s === undefined || s === 'NA' || s === 'None') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseProgressLine(line: string): ProgressLine | null {
  const parts = line.trim().split(/\s+/);
  if (parts[0] !== PROGRESS_PREFIX || parts.length < 6) return null;
  const [, status, dl, total, estimate, speed] = parts;
  const downloadedBytes = num(dl);
  const totalBytes = num(total) ?? num(estimate);
  let percent: number | null = null;
  if (status === 'finished') percent = 100;
  else if (downloadedBytes !== null && totalBytes) percent = Math.min(100, (downloadedBytes / totalBytes) * 100);
  return { status, downloadedBytes, totalBytes, percent, speed: num(speed) };
}

export function parseDoneLine(line: string): { formatId: string; filePath: string } | null {
  const m = /^ytdj-done (\S+) (.+)$/.exec(line.trim());
  return m ? { formatId: m[1], filePath: m[2] } : null;
}

// ---- JSON mapping -----------------------------------------------------------------------------

interface YtThumb {
  url?: string;
  width?: number;
  height?: number;
}

export interface YtEntry {
  _type?: string;
  id?: string;
  title?: string;
  channel?: string | null;
  uploader?: string | null;
  duration?: number | null;
  thumbnail?: string | null;
  thumbnails?: YtThumb[] | null;
  entries?: YtEntry[] | null;
}

/** Smallest https thumbnail at least 320 px wide; else the widest one; else `thumbnail`. */
export function pickThumbnail(e: YtEntry): string | null {
  const thumbs = (e.thumbnails ?? []).filter((t) => typeof t.url === 'string' && t.url.startsWith('https://'));
  const sized = thumbs.filter((t) => typeof t.width === 'number').sort((a, b) => a.width! - b.width!);
  const ok = sized.find((t) => t.width! >= 320) ?? sized[sized.length - 1] ?? thumbs[0];
  if (ok?.url) return ok.url;
  return typeof e.thumbnail === 'string' && e.thumbnail.startsWith('https://') ? e.thumbnail : null;
}

export function entryToMeta(e: YtEntry): TrackMeta | null {
  if (typeof e.id !== 'string' || !isVideoId(e.id)) return null; // channels, playlists, etc.
  return {
    id: e.id,
    title: e.title ?? e.id,
    channel: e.channel ?? e.uploader ?? '',
    durationSec: typeof e.duration === 'number' ? e.duration : null,
    thumbnailUrl: pickThumbnail(e),
    url: watchUrl(e.id),
  };
}

/** The META_TEMPLATE line in a download's stdout. Throws when it is missing or is not about `id`. */
export function parseMetaOutput(stdout: string, id: string): TrackMeta {
  const line = stdout.split('\n').find((l) => l.startsWith(`${META_PREFIX} `));
  if (!line) throw new Error(`yt-dlp finished without reporting metadata for ${id}`);
  const meta = entryToMeta(JSON.parse(line.slice(META_PREFIX.length)) as YtEntry);
  if (meta?.id !== id) throw new Error(`yt-dlp reported metadata for another video than ${id}: ${line}`);
  return meta;
}

/** Map `yt-dlp -J` output (a playlist/search with entries, or a single video) to TrackMeta[]. */
export function mapInfoJson(json: YtEntry): TrackMeta[] {
  const items = Array.isArray(json.entries) ? json.entries : [json];
  const out: TrackMeta[] = [];
  const seen = new Set<string>();
  for (const e of items) {
    const m = e ? entryToMeta(e) : null;
    if (m && !seen.has(m.id)) {
      seen.add(m.id);
      out.push(m);
    }
  }
  return out;
}

// ---- stderr -----------------------------------------------------------------------------------

/**
 * Lines that mean YouTube's JS challenges were not solved (spec §1.5). With these, yt-dlp may
 * quietly pick a worse format, so we treat them as a hard failure.
 */
const CHALLENGE_FAILURE =
  /(\[jsc[^\]]*\].*\b(error|fail)|signature solving failed|challenge solving failed|no supported javascript runtime)/i;

export function challengeFailureLines(stderr: string): string[] {
  return stderr.split(/\r?\n/).filter((l) => CHALLENGE_FAILURE.test(l));
}

/** YouTube's "Sign in to confirm you're not a bot": a temporary block on this network, not a problem with the track. */
export function isBotCheck(stderr: string): boolean {
  return /Sign in to confirm you.re not a bot/.test(stderr);
}

export const BOT_CHECK_MESSAGE =
  'YouTube is temporarily blocking this network because of too many requests. Wait a while, then try again. Tracks you already downloaded still play.';

export const AUDIO_CONTENT_TYPES: Record<string, string> = {
  webm: 'audio/webm',
  weba: 'audio/webm',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
};

export function contentTypeFor(fileName: string): string | null {
  const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
  return AUDIO_CONTENT_TYPES[ext] ?? null;
}

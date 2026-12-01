import { describe, expect, it } from 'vitest';
import {
  challengeFailureLines,
  contentTypeFor,
  mapInfoJson,
  parseDoneLine,
  parseProgressLine,
  parseYoutubeInput,
  type YtEntry,
} from '../../src/main/parse';

describe('parseYoutubeInput', () => {
  const ID = 'FGBhQbmPwH8';
  const LIST = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
  const video = { kind: 'video', id: ID };
  const playlist = { kind: 'playlist', listId: LIST };

  it.each([
    [ID, video],
    [`  ${ID}  `, video],
    [`https://www.youtube.com/watch?v=${ID}`, video],
    [`https://youtube.com/watch?v=${ID}&t=42s`, video],
    [`http://m.youtube.com/watch?feature=share&v=${ID}`, video],
    [`www.youtube.com/watch?v=${ID}`, video],
    [`youtube.com/watch?v=${ID}`, video],
    [`https://youtu.be/${ID}`, video],
    [`https://youtu.be/${ID}?si=abc123&t=10`, video],
    [`youtu.be/${ID}`, video],
    [`https://www.youtube.com/shorts/${ID}`, video],
    [`https://youtube.com/shorts/${ID}?feature=share`, video],
    [`https://www.youtube.com/live/${ID}`, video],
    [`https://www.youtube.com/embed/${ID}`, video],
    [`https://www.youtube-nocookie.com/embed/${ID}`, video],
    [`https://music.youtube.com/watch?v=${ID}&feature=share`, video],
    [`https://www.youtube.com/watch?v=${ID}&list=${LIST}&index=3`, video], // v wins over list
    [`https://www.youtube.com/playlist?list=${LIST}`, playlist],
    [`youtube.com/playlist?list=${LIST}`, playlist],
    [`https://music.youtube.com/playlist?list=OLAK5uy_kVwKcBj4mPrqIUfFzoB8LRmmb0Bb7ixFI`, { kind: 'playlist', listId: 'OLAK5uy_kVwKcBj4mPrqIUfFzoB8LRmmb0Bb7ixFI' }],
    [`https://www.youtube.com/watch?list=${LIST}`, playlist],
  ])('%s', (input, expected) => {
    expect(parseYoutubeInput(input)).toEqual(expected);
  });

  it.each([
    'daft punk one more time',
    '',
    'FGBhQbmPwH', // 10 chars
    'FGBhQbmPwH8x', // 12 chars
    'https://vimeo.com/123456',
    `https://evil.example/watch?v=${ID}`,
    `https://www.youtube.com/@daftpunk`,
    `https://www.youtube.com/watch?v=bad`,
    `https://youtu.be/`,
    `https://www.youtube.com/playlist`,
    `ftp://youtube.com/watch?v=${ID}`,
    `javascript:alert(1)`,
  ])('rejects %j', (input) => {
    expect(parseYoutubeInput(input)).toBeNull();
  });
});

describe('parseProgressLine', () => {
  it('parses a downloading line with a known total', () => {
    expect(parseProgressLine('ytdj-progress downloading 1024 4096 NA 373572.87')).toEqual({
      status: 'downloading',
      downloadedBytes: 1024,
      totalBytes: 4096,
      percent: 25,
      speed: 373572.87,
    });
  });

  it('uses total_bytes_estimate when total is NA', () => {
    const p = parseProgressLine('ytdj-progress downloading 500 NA 1000 NA');
    expect(p).toMatchObject({ totalBytes: 1000, percent: 50, speed: null });
  });

  it('reports unknown percent when no total is known', () => {
    expect(parseProgressLine('ytdj-progress downloading 500 NA NA 12.5')).toMatchObject({ percent: null, speed: 12.5 });
  });

  it('finished is 100%', () => {
    expect(parseProgressLine('ytdj-progress finished 5417353 5417353 NA 25628589.2')?.percent).toBe(100);
  });

  it('clamps above 100 and ignores other lines', () => {
    expect(parseProgressLine('ytdj-progress downloading 2000 1000 NA NA')?.percent).toBe(100);
    expect(parseProgressLine('[download] Destination: x.webm')).toBeNull();
    expect(parseProgressLine('ytdj-progress downloading')).toBeNull();
    expect(parseProgressLine('')).toBeNull();
  });

  it('parses the after_move line, keeping spaces in the path', () => {
    expect(parseDoneLine('ytdj-done 251 /Users/x/Library/Application Support/YouTube DJ/cache/FGBhQbmPwH8.webm')).toEqual({
      formatId: '251',
      filePath: '/Users/x/Library/Application Support/YouTube DJ/cache/FGBhQbmPwH8.webm',
    });
    expect(parseDoneLine('ytdj-progress finished 1 1 NA 1')).toBeNull();
  });
});

describe('mapInfoJson', () => {
  // Trimmed real `yt-dlp --flat-playlist -J "ytsearch3:daft punk one more time"` output.
  const search: YtEntry = {
    _type: 'playlist',
    id: 'daft punk one more time',
    title: 'daft punk one more time',
    entries: [
      {
        _type: 'url',
        id: 'FGBhQbmPwH8',
        title: 'Daft Punk - One More Time (Official Video)',
        duration: 322,
        channel: 'Daft Punk',
        uploader: 'Daft Punk',
        thumbnails: [
          { url: 'https://i.ytimg.com/vi/FGBhQbmPwH8/hq720.jpg?sqp=a', height: 202, width: 360 },
          { url: 'https://i.ytimg.com/vi/FGBhQbmPwH8/hq720.jpg?sqp=b', height: 404, width: 720 },
        ],
      },
      { _type: 'url', id: 'UC_kRDKYrUlrbtrSiyu5Tflg', title: 'Daft Punk', channel: 'Daft Punk' }, // a channel
      {
        _type: 'url',
        id: 'A2VpR8HahKc',
        title: 'One More Time (Live)',
        duration: null,
        channel: null,
        uploader: 'someone',
        thumbnails: [{ url: 'https://i.ytimg.com/vi/A2VpR8HahKc/hqdefault.jpg', height: 94, width: 168 }],
      },
      { _type: 'url', id: 'FGBhQbmPwH8', title: 'duplicate' },
    ],
  };

  it('maps search entries to TrackMeta, dropping non-videos and duplicates', () => {
    expect(mapInfoJson(search)).toEqual([
      {
        id: 'FGBhQbmPwH8',
        title: 'Daft Punk - One More Time (Official Video)',
        channel: 'Daft Punk',
        durationSec: 322,
        thumbnailUrl: 'https://i.ytimg.com/vi/FGBhQbmPwH8/hq720.jpg?sqp=a',
        url: 'https://www.youtube.com/watch?v=FGBhQbmPwH8',
      },
      {
        id: 'A2VpR8HahKc',
        title: 'One More Time (Live)',
        channel: 'someone',
        durationSec: null,
        thumbnailUrl: 'https://i.ytimg.com/vi/A2VpR8HahKc/hqdefault.jpg',
        url: 'https://www.youtube.com/watch?v=A2VpR8HahKc',
      },
    ]);
  });

  it('maps a single-video info dict', () => {
    expect(
      mapInfoJson({ id: 'FGBhQbmPwH8', title: 'T', channel: 'C', duration: 320.5, thumbnail: 'https://i.ytimg.com/vi/x/maxresdefault.jpg' }),
    ).toEqual([
      {
        id: 'FGBhQbmPwH8',
        title: 'T',
        channel: 'C',
        durationSec: 320.5,
        thumbnailUrl: 'https://i.ytimg.com/vi/x/maxresdefault.jpg',
        url: 'https://www.youtube.com/watch?v=FGBhQbmPwH8',
      },
    ]);
  });

  it('empty search', () => {
    expect(mapInfoJson({ _type: 'playlist', entries: [] })).toEqual([]);
  });
});

describe('challengeFailureLines', () => {
  it('flags the real failure output from yt-dlp 2026.10.26 + deno', () => {
    const stderr = [
      'WARNING: [youtube] [jsc] Error solving 2 challenge requests using "deno" provider: Error running deno process (returncode: 1): error: Uncaught (in promise) TypeError: a.addOnDisposeCallback is not a function',
      'WARNING: [youtube] FGBhQbmPwH8: Signature solving failed: Some formats may be missing.',
      'WARNING: [youtube] FGBhQbmPwH8: n challenge solving failed: Some formats may be missing.',
    ].join('\n');
    expect(challengeFailureLines(stderr)).toHaveLength(3);
  });

  it('flags a missing runtime, ignores normal output', () => {
    expect(challengeFailureLines('WARNING: [youtube] No supported JavaScript runtime could be found.')).toHaveLength(1);
    expect(challengeFailureLines('[youtube] [jsc:node] Solving JS challenges using node\nWARNING: something unrelated')).toEqual([]);
    expect(challengeFailureLines('')).toEqual([]);
  });
});

describe('contentTypeFor', () => {
  it('maps cached containers', () => {
    expect(contentTypeFor('FGBhQbmPwH8.webm')).toBe('audio/webm');
    expect(contentTypeFor('FGBhQbmPwH8.m4a')).toBe('audio/mp4');
    expect(contentTypeFor('FGBhQbmPwH8.part')).toBeNull();
  });
});

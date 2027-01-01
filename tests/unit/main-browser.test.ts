import { describe, expect, it } from 'vitest';
import { cleanPageTitle, parsePick, routeFor, toViewBounds, videoIdFromUrl } from '../../src/main/browser-rules';

const ID = 'FGBhQbmPwH8';

describe('routeFor', () => {
  it.each([
    ['https://www.youtube.com/', 'view'],
    ['https://youtube.com/results?search_query=x', 'view'],
    ['https://consent.youtube.com/m?continue=x', 'view'],
    ['https://WWW.YouTube.com/', 'view'],
    [`https://youtu.be/${ID}`, 'view'],
    ['https://accounts.google.com/ServiceLogin?service=youtube', 'view'],
    ['https://consent.google.com/', 'view'],
    ['https://www.google.com/search?q=x', 'external'],
    ['https://open.spotify.com/track/1', 'external'],
    ['http://example.com/', 'external'],
    // Lookalikes: YouTube's name somewhere other than the end of the host.
    ['https://youtube.com.evil.example/', 'external'],
    ['https://notyoutube.com/', 'external'],
    ['https://evil.example/youtube.com', 'external'],
    ['https://youtube.com@evil.example/', 'external'],
    ['https://accounts.google.com.evil.example/', 'external'],
    ['https://x.accounts.google.com/', 'external'],
    ['mailto:someone@example.com', 'refuse'],
    ['file:///etc/passwd', 'refuse'],
    ['javascript:alert(1)', 'refuse'],
    ['ytdj-audio://track/x', 'refuse'],
    ['about:blank', 'refuse'],
    ['', 'refuse'],
  ])('%s → %s', (url, route) => {
    expect(routeFor(url)).toBe(route);
  });
});

describe('videoIdFromUrl', () => {
  it.each([
    [`https://www.youtube.com/watch?v=${ID}`, ID],
    [`https://www.youtube.com/watch?v=${ID}&list=RD${ID}&index=2`, ID],
    [`https://music.youtube.com/watch?v=${ID}`, ID],
    [`https://www.youtube.com/shorts/${ID}`, ID],
    [`https://www.youtube.com/live/${ID}?feature=share`, ID],
    ['https://www.youtube.com/', null],
    ['https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI', null],
    ['https://www.youtube.com/watch?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI', null],
    [`https://www.youtube.com/embed/${ID}`, null],
    ['https://www.youtube.com/shorts/', null],
    [`https://evil.example/watch?v=${ID}`, null],
    [ID, null],
    ['', null],
  ])('%s → %s', (url, id) => {
    expect(videoIdFromUrl(url)).toBe(id);
  });
});

it('cleanPageTitle strips the notification count and the site name', () => {
  expect(cleanPageTitle('(3) One More Time - YouTube')).toBe('One More Time');
  expect(cleanPageTitle('(99+) One More Time - YouTube')).toBe('One More Time');
  expect(cleanPageTitle('One More Time (Live) - YouTube')).toBe('One More Time (Live)');
  expect(cleanPageTitle('YouTube')).toBe('');
  expect(cleanPageTitle('How I use YouTube')).toBe('How I use YouTube');
});

it('toViewBounds scales by the zoom factor, rounds, and rejects nonsense', () => {
  expect(toViewBounds({ x: 10, y: 100.4, width: 801, height: 400 }, 1.25)).toEqual({ x: 13, y: 126, width: 1001, height: 500 });
  for (const bad of [-1, NaN, Infinity, undefined as unknown as number]) {
    expect(() => toViewBounds({ x: 0, y: 0, width: bad, height: 1 }, 1)).toThrow('Invalid browser bounds');
  }
});

describe('parsePick', () => {
  it('keeps only the known fields, trims and caps the title', () => {
    expect(parsePick({ id: ID, title: '  One More Time ', target: 'A', extra: 1 })).toEqual({ id: ID, title: 'One More Time', target: 'A' });
    expect(parsePick({ id: ID, title: 'x'.repeat(5000), target: 'queue' }).title).toHaveLength(200);
  });

  it.each([
    [undefined],
    ['A'],
    [{ id: '../../etc', title: 't', target: 'A' }],
    [{ id: [ID], title: 't', target: 'A' }],
    [{ id: ID, title: 't', target: 'C' }],
    [{ id: ID, title: 't' }],
    [{ id: ID, title: { a: 1 }, target: 'B' }],
    [{ id: ID, title: '   ', target: 'B' }],
  ])('rejects %j', (raw) => {
    expect(() => parsePick(raw)).toThrow('Invalid pick');
  });
});

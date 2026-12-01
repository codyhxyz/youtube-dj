// Classifies the library's single input box: search text vs. something yt-dlp should resolve.

export type InputKind = 'empty' | 'search' | 'resolve';

const YT_HOST = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i;
const BARE_ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID = /^(PL|OL|UU|LL|RD|FL)[A-Za-z0-9_-]{10,}$/;

function asUrl(text: string): URL | null {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const u = new URL(withScheme);
    return u.hostname.includes('.') ? u : null;
  } catch {
    return null;
  }
}

/**
 * URLs (YouTube or any http(s) link), bare 11-char video ids and playlist ids resolve; everything else searches.
 * A bare 11-char token only counts as an id if it has a digit, "-" or "_" (so "TaylorSwift" still searches).
 */
export function classifyInput(raw: string): InputKind {
  const text = raw.trim();
  if (!text) return 'empty';
  if (/\s/.test(text)) return 'search';
  if (/^https?:\/\//i.test(text)) return 'resolve';
  const u = asUrl(text);
  if (u && YT_HOST.test(u.hostname)) return 'resolve';
  if (BARE_ID.test(text) && /[0-9_-]/.test(text)) return 'resolve';
  if (PLAYLIST_ID.test(text)) return 'resolve';
  return 'search';
}

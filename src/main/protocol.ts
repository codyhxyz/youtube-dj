// ytdj-audio://track/<id> → the cached audio file. See spec §4.4.
import { protocol } from 'electron';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { AUDIO_SCHEME } from '@shared/ipc';
import { contentTypeFor, isVideoId } from './parse';

/** Must run before app 'ready'. */
export function registerAudioSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: AUDIO_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
    },
  ]);
}

function notFound(msg: string): Response {
  return new Response(msg, { status: 404, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' } });
}

/** `lookup(id)` returns the absolute path of the cached file, or null if the track isn't cached. */
export function handleAudioProtocol(lookup: (id: string) => Promise<string | null>): void {
  protocol.handle(AUDIO_SCHEME, async (req) => {
    const url = new URL(req.url);
    const id = decodeURIComponent(url.pathname.replace(/^\//, ''));
    if (url.hostname !== 'track' || !isVideoId(id)) return notFound(`Bad audio URL: ${req.url}`);
    const file = await lookup(id);
    if (!file) return notFound(`Track ${id} is not cached`);
    let size: number;
    try {
      size = (await stat(file)).size;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return notFound(`Cached file for ${id} is missing: ${file}`);
      throw e;
    }
    const type = contentTypeFor(file);
    if (!type) throw new Error(`No content type for ${file}`);
    const body = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': type,
        'content-length': String(size),
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
      },
    });
  });
}

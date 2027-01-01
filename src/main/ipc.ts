// Main-side implementation of YtdjApi (src/shared/ipc.ts).
import { app, BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { IPC } from '@shared/ipc';
import type { CachedTrack, Settings, TrackMeta, TrackPatch } from '@shared/types';
import type { Binaries } from './binaries';
import type { Library } from './library';
import type { SettingsStore } from './settings';
import { isVideoId } from './parse';
import type { Ytdlp } from './ytdlp';

/** Sends to the app's own windows. The YouTube view is not a BrowserWindow, so it never hears these. */
export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

/** ipcMain.handle for the app's own page only. The YouTube page runs in this app too and must not get through. */
export function handle(channel: string, listener: (e: IpcMainInvokeEvent, ...args: any[]) => unknown): void {
  ipcMain.handle(channel, (e, ...args) => {
    const fromApp = BrowserWindow.getAllWindows().some((w) => w.webContents === e.sender);
    if (!fromApp || e.senderFrame !== e.sender.mainFrame) throw new Error(`${channel} refused: not the app's own page`);
    return listener(e, ...args);
  });
}

export function recordingsDir(): string {
  return join(app.getPath('music'), 'YouTube DJ', 'Recordings');
}

async function fileExists(p: string): Promise<boolean> {
  try {
    return (await stat(p)).size > 0;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

export interface MainServices {
  binaries: Binaries;
  ytdlp: Ytdlp;
  library: Library;
  settings: SettingsStore;
}

export function registerIpc({ binaries, ytdlp, library, settings }: MainServices): void {
  handle(IPC.search, (_e, query: string, limit?: number) => ytdlp.search(query, limit ?? 20));
  handle(IPC.resolve, (_e, input: string) => ytdlp.resolve(input));

  handle(IPC.download, async (_e, meta: TrackMeta): Promise<CachedTrack> => {
    if (!meta || !isVideoId(meta.id)) throw new Error(`Invalid track to download: ${JSON.stringify(meta)}`);
    const existing = await library.get(meta.id);
    if (existing && (await fileExists(library.filePath(existing)))) return existing;
    const res = await ytdlp.download(meta.id);
    if (res.formatId) console.log(`[download] ${meta.id}: format ${res.formatId}, ${res.bytes} bytes`);
    // The caller's metadata may be provisional (a browser pick knows only id and title); yt-dlp's is the real one.
    return library.addDownloaded(res.meta ?? meta, res.fileName, res.bytes);
  });

  handle(IPC.listLibrary, () => library.list());
  handle(IPC.updateTrack, (_e, id: string, patch: TrackPatch) => library.update(id, patch));
  handle(IPC.removeTrack, (_e, id: string) => library.remove(id));

  handle(IPC.getSettings, () => settings.get());
  handle(IPC.setSettings, (_e, patch: Partial<Settings>) => settings.set(patch));

  handle(IPC.saveRecording, async (_e, data: ArrayBuffer | Uint8Array, fileName: string) => {
    const name = basename(fileName ?? '');
    if (!name || name !== fileName || name.startsWith('.')) throw new Error(`Invalid recording file name: "${fileName}"`);
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const dir = recordingsDir();
    await mkdir(dir, { recursive: true });
    const path = join(dir, name);
    await writeFile(path, bytes, { flag: 'wx' }); // never overwrite an earlier recording
    return path;
  });

  handle(IPC.revealInFinder, (_e, path: string) => {
    shell.showItemInFolder(path);
  });

  handle(IPC.toolStatus, () => binaries.getStatus());
  handle(IPC.updateTools, async () => {
    await binaries.update();
    return binaries.getStatus();
  });

  binaries.onChange((s) => broadcast(IPC.toolStatusChanged, s));
}

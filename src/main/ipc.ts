// Main-side implementation of YtdjApi (src/shared/ipc.ts).
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { IPC } from '@shared/ipc';
import type { CachedTrack, Settings, TrackMeta, TrackPatch } from '@shared/types';
import type { Binaries } from './binaries';
import type { Library } from './library';
import type { SettingsStore } from './settings';
import { isVideoId } from './parse';
import type { Ytdlp } from './ytdlp';

export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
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
  ipcMain.handle(IPC.search, (_e, query: string, limit?: number) => ytdlp.search(query, limit ?? 20));
  ipcMain.handle(IPC.resolve, (_e, input: string) => ytdlp.resolve(input));

  ipcMain.handle(IPC.download, async (_e, meta: TrackMeta): Promise<CachedTrack> => {
    if (!meta || !isVideoId(meta.id)) throw new Error(`Invalid track to download: ${JSON.stringify(meta)}`);
    const existing = await library.get(meta.id);
    if (existing && (await fileExists(library.filePath(existing)))) return existing;
    const res = await ytdlp.download(meta.id);
    if (res.formatId) console.log(`[download] ${meta.id}: format ${res.formatId}, ${res.bytes} bytes`);
    return library.addDownloaded(meta, res.fileName, res.bytes);
  });

  ipcMain.handle(IPC.listLibrary, () => library.list());
  ipcMain.handle(IPC.updateTrack, (_e, id: string, patch: TrackPatch) => library.update(id, patch));
  ipcMain.handle(IPC.removeTrack, (_e, id: string) => library.remove(id));

  ipcMain.handle(IPC.getSettings, () => settings.get());
  ipcMain.handle(IPC.setSettings, (_e, patch: Partial<Settings>) => settings.set(patch));

  ipcMain.handle(IPC.saveRecording, async (_e, data: ArrayBuffer | Uint8Array, fileName: string) => {
    const name = basename(fileName ?? '');
    if (!name || name !== fileName || name.startsWith('.')) throw new Error(`Invalid recording file name: "${fileName}"`);
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const dir = recordingsDir();
    await mkdir(dir, { recursive: true });
    const path = join(dir, name);
    await writeFile(path, bytes, { flag: 'wx' }); // never overwrite an earlier recording
    return path;
  });

  ipcMain.handle(IPC.revealInFinder, (_e, path: string) => {
    shell.showItemInFolder(path);
  });

  ipcMain.handle(IPC.toolStatus, () => binaries.getStatus());
  ipcMain.handle(IPC.updateTools, async () => {
    await binaries.update();
    return binaries.getStatus();
  });

  binaries.onChange((s) => broadcast(IPC.toolStatusChanged, s));
}

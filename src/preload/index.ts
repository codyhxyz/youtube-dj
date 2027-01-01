// Sandboxed preload: exposes window.ytdj (YtdjApi) over contextBridge. Only `electron` is requirable here.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { AUDIO_SCHEME, IPC, type YtdjApi } from '@shared/ipc';
import type { BrowserPick, BrowserState, DownloadProgress, ToolStatus } from '@shared/types';

/** ipcRenderer.invoke, minus Electron's "Error invoking remote method '…': Error:" prefix so the UI shows the real message. */
async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return (await ipcRenderer.invoke(channel, ...args)) as T;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(msg.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ''));
  }
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: YtdjApi = {
  search: (query, limit) => invoke(IPC.search, query, limit),
  resolve: (input) => invoke(IPC.resolve, input),
  download: (meta) => invoke(IPC.download, meta),
  onDownloadProgress: (cb) => subscribe<DownloadProgress>(IPC.downloadProgress, cb),
  audioUrl: (id) => `${AUDIO_SCHEME}://track/${encodeURIComponent(id)}`,

  listLibrary: () => invoke(IPC.listLibrary),
  updateTrack: (id, patch) => invoke(IPC.updateTrack, id, patch),
  removeTrack: (id) => invoke(IPC.removeTrack, id),

  getSettings: () => invoke(IPC.getSettings),
  setSettings: (patch) => invoke(IPC.setSettings, patch),

  saveRecording: (data, fileName) => invoke(IPC.saveRecording, data, fileName),
  revealInFinder: (path) => invoke(IPC.revealInFinder, path),

  toolStatus: () => invoke(IPC.toolStatus),
  onToolStatus: (cb) => subscribe<ToolStatus>(IPC.toolStatusChanged, cb),
  updateTools: () => invoke(IPC.updateTools),

  browser: {
    show: (bounds) => invoke(IPC.browserShow, bounds),
    hide: () => invoke(IPC.browserHide),
    back: () => invoke(IPC.browserBack),
    forward: () => invoke(IPC.browserForward),
    reload: () => invoke(IPC.browserReload),
    home: () => invoke(IPC.browserHome),
    setMuted: (muted) => invoke(IPC.browserSetMuted, muted),
    getState: () => invoke(IPC.browserGetState),
    onState: (cb) => subscribe<BrowserState>(IPC.browserState, cb),
    onPick: (cb) => subscribe<BrowserPick>(IPC.browserPick, cb),
  },

  isTest: process.env.YTDJ_TEST === '1',
};

contextBridge.exposeInMainWorld('ytdj', api);

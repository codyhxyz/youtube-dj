// Boot shell — the main-process agent implements the full YtdjApi here.
import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('ytdj', { isTest: process.env.YTDJ_TEST === '1' });

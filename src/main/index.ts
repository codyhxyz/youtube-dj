import { app, BrowserWindow, nativeTheme, session } from 'electron';
import { join } from 'node:path';
import { IPC } from '@shared/ipc';
import { Binaries } from './binaries';
import { registerBrowser } from './browser';
import { broadcast, registerIpc } from './ipc';
import { Library } from './library';
import { handleAudioProtocol, registerAudioSchemePrivileges } from './protocol';
import { SettingsStore } from './settings';
import { Ytdlp } from './ytdlp';

// Tests (and anyone who wants an isolated profile) point userData somewhere else.
if (process.env.YTDJ_USER_DATA) app.setPath('userData', process.env.YTDJ_USER_DATA);

// Tests run the real app without touching the person at the Mac: no window, no Dock icon, no focus, no sound.
const hidden = process.env.YTDJ_HIDDEN === '1';
if (hidden) {
  app.setActivationPolicy('accessory');
  app.commandLine.appendSwitch('mute-audio'); // zero volume, in case a stream ever opens
}

// The app is only dark. YouTube's page follows this, so it is dark too on a Mac in light mode.
nativeTheme.themeSource = 'dark';

registerAudioSchemePrivileges();

const userData = app.getPath('userData');
const cacheDir = join(userData, 'cache');

// The JS runtime for YouTube's challenges is this very binary, run as Node (see README).
const binaries = new Binaries(join(userData, 'bin'), process.execPath);
const library = new Library(join(userData, 'library.json'), cacheDir);
const settings = new SettingsStore(join(userData, 'settings.json'));
const ytdlp = new Ytdlp({
  tools: () => binaries.ready(),
  cacheDir,
  ytdlpCacheDir: join(userData, 'yt-dlp-cache'),
  onProgress: (p) => broadcast(IPC.downloadProgress, p),
});

const ALLOWED_PERMISSIONS = new Set(['media', 'midi', 'midiSysex', 'speaker-selection']);

function createWindow(): void {
  const win = new BrowserWindow({
    show: !hidden,
    width: 1440,
    height: 900,
    minWidth: 1200,
    minHeight: 760,
    backgroundColor: '#0b0b0d',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  // Keeps the page from opening any speaker stream. The audio graph still runs, so tests can measure it.
  win.webContents.setAudioMuted(hidden);
  registerBrowser(win, hidden);
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
}

app.whenReady().then(() => {
  // Output-device selection (setSinkId, device labels) and Web MIDI.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED_PERMISSIONS.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));

  handleAudioProtocol(async (id) => {
    const track = await library.get(id);
    return track ? library.filePath(track) : null;
  });
  registerIpc({ binaries, ytdlp, library, settings });
  createWindow();

  // Install/verify yt-dlp in the background; progress and failures go out via ToolStatus.
  binaries.ready().catch((e: unknown) => console.error('[binaries] not ready:', e));
});

app.on('window-all-closed', () => app.quit());

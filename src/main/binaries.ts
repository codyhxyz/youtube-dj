// Managed yt-dlp in userData/bin plus the JS runtime used for YouTube's challenges. See spec §4.1.
//
// JS runtime: the app's own Electron binary, run as Node via ELECTRON_RUN_AS_NODE=1 and handed to
// yt-dlp with `--no-js-runtimes --js-runtimes node:<path>`. The official yt-dlp_macos executable
// bundles the EJS challenge solver (yt_dlp_ejs), so no remote components are needed. See README.
//
// No Electron imports here so the same code runs in the live integration test.
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ToolStatus } from '@shared/types';
import { run, toolEnv } from './proc';
import { writeJsonAtomic } from './jsonfile';

const RELEASE_API = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest';
const ASSET = 'yt-dlp_macos';
const SUMS = 'SHA2-256SUMS';
const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface ToolPaths {
  ytdlpPath: string;
  jsRuntimePath: string;
}

interface ToolsState {
  lastUpdateCheck: number | null;
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

/** GET that fails loudly on HTTP errors and on stalls (a hung socket must not hang readiness forever). */
async function fetchOk(url: string, timeoutMs: number, accept?: string): Promise<Response> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'YouTube-DJ-app', ...(accept ? { Accept: accept } : {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((e: Error) => {
    throw new Error(`GET ${url} failed: ${e.name === 'TimeoutError' ? `no response within ${timeoutMs / 1000} s` : e.message}`);
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 500);
    throw new Error(`GET ${url} failed: HTTP ${res.status} ${res.statusText}${body ? `: ${body}` : ''}`);
  }
  return res;
}

/** Download the official yt-dlp_macos from the latest GitHub release, verify its SHA-256, install it. */
export async function downloadYtdlp(dest: string): Promise<string> {
  const rel = (await (await fetchOk(RELEASE_API, 30_000, 'application/vnd.github+json')).json()) as {
    tag_name: string;
    assets: { name: string; browser_download_url: string }[];
  };
  const asset = rel.assets.find((a) => a.name === ASSET);
  const sums = rel.assets.find((a) => a.name === SUMS);
  if (!asset || !sums) throw new Error(`yt-dlp release ${rel.tag_name} has no ${ASSET} / ${SUMS} asset`);

  const sumsText = await (await fetchOk(sums.browser_download_url, 30_000)).text();
  const expected = new RegExp(`^([0-9a-f]{64})\\s+\\*?${ASSET}$`, 'm').exec(sumsText)?.[1];
  if (!expected) throw new Error(`${SUMS} for yt-dlp ${rel.tag_name} has no entry for ${ASSET}`);

  const bytes = Buffer.from(
    await (await fetchOk(asset.browser_download_url, 300_000)).arrayBuffer().catch((e: Error) => {
      throw new Error(`Downloading ${asset.browser_download_url} failed: ${e.message}`);
    }),
  );
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) {
    throw new Error(`yt-dlp ${rel.tag_name} checksum mismatch: expected ${expected}, got ${actual}`);
  }
  const tmp = `${dest}.download`;
  await writeFile(tmp, bytes, { mode: 0o755 });
  await chmod(tmp, 0o755);
  await rename(tmp, dest);
  return rel.tag_name;
}

export async function ytdlpVersion(ytdlpPath: string): Promise<string> {
  return (await run(ytdlpPath, ['--version'])).stdout.trim();
}

/** Version of the JS runtime as Node sees it (`v24.x`); proves ELECTRON_RUN_AS_NODE works. */
export async function jsRuntimeVersion(jsRuntimePath: string): Promise<string> {
  return (await run(jsRuntimePath, ['--version'], { env: toolEnv() })).stdout.trim();
}

export class Binaries {
  readonly ytdlpPath: string;
  private readonly statePath: string;
  private status: ToolStatus;
  private readyPromise: Promise<ToolPaths> | null = null;
  private updatePromise: Promise<void> | null = null;
  private readonly listeners = new Set<(s: ToolStatus) => void>();

  constructor(
    private readonly binDir: string,
    private readonly jsRuntimePath: string,
  ) {
    this.ytdlpPath = join(binDir, 'yt-dlp');
    this.statePath = join(binDir, 'tools.json');
    this.status = {
      ytdlp: { path: null, version: null, lastUpdateCheck: null, updating: false },
      jsRuntime: { name: 'node (Electron)', path: jsRuntimePath, version: null },
      ready: false,
      error: null,
    };
  }

  getStatus(): ToolStatus {
    return structuredClone(this.status);
  }

  onChange(cb: (s: ToolStatus) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private set(patch: Partial<Omit<ToolStatus, 'ytdlp'>> & { ytdlp?: Partial<ToolStatus['ytdlp']> }): void {
    this.status = {
      ...this.status,
      ...patch,
      ytdlp: { ...this.status.ytdlp, ...patch.ytdlp },
      jsRuntime: { ...this.status.jsRuntime, ...patch.jsRuntime },
    };
    const snapshot = this.getStatus();
    for (const cb of this.listeners) cb(snapshot);
  }

  /**
   * Resolves once yt-dlp and the JS runtime are installed and runnable. Rejects with the real
   * error otherwise; the next call retries (e.g. after the network comes back).
   */
  ready(): Promise<ToolPaths> {
    if (!this.readyPromise) {
      this.readyPromise = this.ensure().catch((err: unknown) => {
        this.readyPromise = null;
        const message = err instanceof Error ? err.message : String(err);
        this.set({ ready: false, error: message, ytdlp: { updating: false } });
        throw err;
      });
    }
    return this.readyPromise;
  }

  private async readState(): Promise<ToolsState> {
    if (!(await exists(this.statePath))) return { lastUpdateCheck: null };
    return JSON.parse(await readFile(this.statePath, 'utf8')) as ToolsState;
  }

  private async ensure(): Promise<ToolPaths> {
    await mkdir(this.binDir, { recursive: true });
    const state = await this.readState();
    this.set({ ytdlp: { lastUpdateCheck: state.lastUpdateCheck }, error: null });

    let freshlyDownloaded = false;
    if (!(await exists(this.ytdlpPath))) {
      this.set({ ytdlp: { updating: true } });
      await downloadYtdlp(this.ytdlpPath);
      freshlyDownloaded = true;
      state.lastUpdateCheck = Date.now();
      await writeJsonAtomic(this.statePath, state);
    }
    const [version, jsVersion] = await Promise.all([
      ytdlpVersion(this.ytdlpPath).catch((e: Error) => {
        throw new Error(`yt-dlp at ${this.ytdlpPath} does not run: ${e.message}`);
      }),
      jsRuntimeVersion(this.jsRuntimePath).catch((e: Error) => {
        throw new Error(`JS runtime ${this.jsRuntimePath} (ELECTRON_RUN_AS_NODE) does not run: ${e.message}`);
      }),
    ]);
    this.set({
      ready: true,
      error: null,
      ytdlp: { path: this.ytdlpPath, version, updating: false, lastUpdateCheck: state.lastUpdateCheck },
      jsRuntime: { name: 'node (Electron)', path: this.jsRuntimePath, version: jsVersion },
    });

    const stale = state.lastUpdateCheck === null || Date.now() - state.lastUpdateCheck > UPDATE_INTERVAL_MS;
    if (!freshlyDownloaded && stale) {
      // Runs in the background; its outcome (including failure) is reported through ToolStatus.
      void this.update().catch((e: unknown) => console.error('[binaries] yt-dlp update failed:', e));
    }
    return { ytdlpPath: this.ytdlpPath, jsRuntimePath: this.jsRuntimePath };
  }

  /**
   * `yt-dlp -U` now. A failed update leaves the existing (working) yt-dlp in place, sets
   * ToolStatus.error to yt-dlp's stderr, and rejects; lastUpdateCheck is not advanced, so it
   * retries next launch.
   */
  update(): Promise<void> {
    if (!this.updatePromise) {
      this.updatePromise = this.doUpdate().finally(() => (this.updatePromise = null));
    }
    return this.updatePromise;
  }

  private async doUpdate(): Promise<void> {
    await this.ready(); // installs yt-dlp if it is missing
    this.set({ ytdlp: { updating: true } });
    try {
      await run(this.ytdlpPath, ['-U']);
      const version = await ytdlpVersion(this.ytdlpPath);
      const lastUpdateCheck = Date.now();
      await writeJsonAtomic(this.statePath, { lastUpdateCheck } satisfies ToolsState);
      this.set({ error: null, ytdlp: { version, lastUpdateCheck, updating: false } });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.set({ error: `yt-dlp update failed: ${message}`, ytdlp: { updating: false } });
      throw e;
    }
  }
}

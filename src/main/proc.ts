// Child-process helpers shared by binaries.ts and ytdlp.ts. No Electron imports (usable from tests).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/**
 * A hermetic environment for yt-dlp and its JS runtime: no Homebrew on PATH, and
 * ELECTRON_RUN_AS_NODE so the Electron binary we hand to `--js-runtimes node:` behaves as Node.
 */
export function toolEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    ELECTRON_RUN_AS_NODE: '1',
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    PYTHONIOENCODING: 'utf-8',
  };
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  return env;
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
    readonly code: number | null,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

/**
 * Run a command to completion. Rejects with the process's real stderr (or the spawn error) when it
 * exits non-zero. `onLine` receives each stdout line as it arrives.
 */
export function run(
  cmd: string,
  args: string[],
  opts: { env?: NodeJS.ProcessEnv; onLine?: (line: string) => void } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: opts.env ?? toolEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    const out: string[] = [];
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => (stderr += d));
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      out.push(line);
      opts.onLine?.(line);
    });
    let spawnError: Error | null = null;
    child.on('error', (err) => (spawnError = err));
    child.on('close', (code, signal) => {
      rl.close();
      const stdout = out.join('\n');
      if (spawnError) {
        reject(new ProcessError(`Could not run ${cmd}: ${spawnError.message}`, stderr, code));
      } else if (code !== 0) {
        const why = stderr.trim() || `${cmd} exited with ${signal ? `signal ${signal}` : `code ${code}`}`;
        reject(new ProcessError(why, stderr, code));
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

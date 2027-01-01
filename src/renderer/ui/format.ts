// Pure display formatting. Uses the typographic minus (U+2212) for negative values in readouts.
import type { DownloadProgress } from '@shared/types';
import type { LoadPhase } from '../state/store';

export const MINUS = '−';

function signed(v: number, decimals: number): string {
  const r = Number(v.toFixed(decimals));
  const abs = Math.abs(r).toFixed(decimals);
  if (r > 0) return `+${abs}`;
  if (r < 0) return `${MINUS}${abs}`;
  return `±${abs}`;
}

/** Pitch knob readout number: "+2.35", "−0.10", "±0.00". */
export function formatSemis(v: number): string {
  return signed(v, 2);
}

/** Tempo percent: "+3.20%", "±0.00%". */
export function formatPct(v: number, decimals = 2): string {
  return `${signed(v, decimals)}%`;
}

export function formatBpm(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(2);
}

/** "3:07.4" (tenths) or "3:07". Negative values are clamped to 0. */
export function formatTime(sec: number, tenths = false): string {
  const s = Math.max(0, sec);
  const whole = tenths ? Math.floor(s * 10) / 10 : Math.floor(s);
  const m = Math.floor(whole / 60);
  const rest = whole - m * 60;
  const ss = tenths ? rest.toFixed(1).padStart(4, '0') : String(Math.floor(rest)).padStart(2, '0');
  return `${m}:${ss}`;
}

export function formatRemaining(positionSec: number, durationSec: number, tenths = false): string {
  return `${MINUS}${formatTime(Math.max(0, durationSec - positionSec), tenths)}`;
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** EQ / trim readout: "−∞ dB", "+3.0 dB", "0.0 dB". */
export function formatDb(v: number): string {
  if (v === -Infinity) return `${MINUS}∞ dB`;
  const r = Number(v.toFixed(1));
  if (r === 0) return '0.0 dB';
  return `${r > 0 ? '+' : MINUS}${Math.abs(r).toFixed(1)} dB`;
}

/** Bipolar filter knob: "LPF 40%", "Off", "HPF 25%". */
export function formatFilter(v: number): string {
  const pct = Math.round(Math.abs(v) * 100);
  if (pct === 0) return 'Off';
  return `${v < 0 ? 'LPF' : 'HPF'} ${pct}%`;
}

export function formatPercent01(v: number): string {
  return `${Math.round(v * 100)}%`;
}

/** Crossfader / cue mix: "A 40%", "Center", "B 100%". */
export function formatBalance(v: number, left = 'A', right = 'B'): string {
  const pct = Math.round(Math.abs(v) * 100);
  if (pct === 0) return 'Center';
  return `${v < 0 ? left : right} ${pct}%`;
}

export function formatSpeed(bytesPerSec: number | null): string {
  if (bytesPerSec == null) return '';
  if (bytesPerSec > 1e6) return `${(bytesPerSec / 1e6).toFixed(1)} MB/s`;
  return `${Math.round(bytesPerSec / 1e3)} kB/s`;
}

/** What a deck is doing while a track loads, or null when it isn't loading. */
export function loadStatus(phase: LoadPhase, dl: DownloadProgress | undefined): string | null {
  if (phase === 'downloading') return dl?.phase === 'downloading' ? `Downloading ${Math.round(dl.percent)}% ${formatSpeed(dl.speed)}` : 'Starting download…';
  if (phase === 'decoding') return 'Decoding…';
  if (phase === 'analyzing') return 'Analyzing beats and key…';
  return null;
}

/** Recording file name from a local date: "2026-12-01 21.04.33.webm" (no colons, Finder-friendly). */
export function recordingFileName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}.webm`;
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

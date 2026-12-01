// Opt-in sanity check on a real track. Decode one to raw float PCM first, e.g.
//   ffmpeg -i track.webm -f f32le -ac 2 -ar 48000 track.f32
//   YTDJ_REAL_TRACK_F32=track.f32 YTDJ_REAL_TRACK_BPM=123 npx vitest run tests/unit/analysis-real.test.ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyzeChannels } from '../../src/renderer/analysis/analyze';
import { keyName } from '../../src/renderer/audio/keys';

const path = process.env.YTDJ_REAL_TRACK_F32;

describe.skipIf(!path)('real track (YTDJ_REAL_TRACK_F32)', () => {
  it('BPM is in range and a key is found', () => {
    const SR = 48000;
    const buf = readFileSync(path!);
    const inter = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    const n = inter.length / 2;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      l[i] = inter[2 * i];
      r[i] = inter[2 * i + 1];
    }
    const t0 = performance.now();
    const { analysis } = analyzeChannels([l, r], SR);
    const ms = performance.now() - t0;
    const k = analysis!.key!;
    console.log(`  ${(n / SR).toFixed(1)} s track: ${analysis!.bpm} BPM, first beat ${analysis!.firstBeatSec}s, key ${keyName(k.tonic, k.mode)} (${k.camelot}, confidence ${k.confidence.toFixed(3)}), ${ms.toFixed(0)} ms`);
    const expected = Number(process.env.YTDJ_REAL_TRACK_BPM ?? NaN);
    if (Number.isFinite(expected)) {
      const bpm = analysis!.bpm!;
      const folded = [bpm, bpm * 2, bpm / 2].some((b) => Math.abs(b - expected) <= 1);
      expect(folded).toBe(true);
    }
  });
});

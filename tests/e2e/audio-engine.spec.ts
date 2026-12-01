// Real-browser proof of the audio engine: boots the actual engine (Signalsmith worklet, mixer graph,
// analysis worker) in Playwright's Chromium via the harness page in tests/audio-harness/, and
// measures what comes out of the master bus.
import { resolve } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';

// The harness exposes window.__harness (see tests/audio-harness/main.ts) and the app's test hooks
// (window.__ytdjTest, src/renderer/audio/test-hooks.ts).
type H = NonNullable<Window['__harness']>;

let server: ViteDevServer;
let browser: Browser;
let page: Page;
const consoleErrors: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  server = await createServer({ configFile: resolve('tests/audio-harness/vite.config.ts'), server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  const url = server.resolvedUrls!.local[0];
  // --mute-audio silences the speakers; the AudioContext still renders (and is what we measure).
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  await page.goto(url);
  const status = await page.waitForFunction(() => (window.__harness ? 'ready' : document.getElementById('status')?.textContent?.startsWith('boot failed') ? document.getElementById('status')!.textContent : null), null, { timeout: 30_000 });
  expect(await status.jsonValue()).toBe('ready');
});

test.afterAll(async () => {
  await browser?.close();
  await server?.close();
});

test.beforeEach(async () => {
  await page.evaluate(() => window.__harness!.reset());
});

const run = <T>(fn: (h: H, t: NonNullable<Window['__ytdjTest']>) => Promise<T>) =>
  page.evaluate(`(${fn.toString()})(window.__harness, window.__ytdjTest)`) as Promise<T>;

test('engine boots with the patched stretch worklet under the app CSP', async () => {
  const info = await run(async (h) => h.info());
  console.log('engine:', JSON.stringify(info));
  expect(info.state).toBe('running');
  expect(info.latency.total).toBeCloseTo(0.09, 3); // STRETCH_CONFIG.blockMs
  expect(info.latency.output).toBeCloseTo(0.045, 3);
});

test('pitch: 440 Hz sine at +12 / −12 / +0.5 st (master analyser)', async () => {
  const r = await run(async (h, t) => {
    await t.loadSine('A', 440, 30);
    const d = t.engine.decks.A;
    t.engine.mixer.setCrossfader(-1);
    d.play();
    const out: Record<string, number> = {};
    for (const st of [0, 12, -12, 0.5]) {
      d.setPitchSemis(st);
      await h.sleep(900);
      out[st] = t.dominantFrequency();
    }
    return out;
  });
  console.log('dominant Hz by semitones:', JSON.stringify(r));
  expect(Math.abs(r['0'] / 440 - 1)).toBeLessThan(0.005);
  expect(Math.abs(r['12'] / 880 - 1)).toBeLessThan(0.02);
  expect(Math.abs(r['-12'] / 220 - 1)).toBeLessThan(0.02);
  expect(Math.abs(r['0.5'] / (440 * Math.pow(2, 0.5 / 12)) - 1)).toBeLessThan(0.005);
});

test('pitch is exact to 0.01 % — bass included, with tempo changes', async () => {
  // Regression test for vendor/signalsmith-stretch.mjs patches 1 and 2 (stock: 110 Hz +3 st was +1 % sharp).
  const r = await run(async (h, t) => {
    const d = t.engine.decks.A;
    t.engine.mixer.setCrossfader(-1);
    d.setTempoRange(16);
    const out: { hz: number; st: number; tempo: number; got: number; want: number }[] = [];
    for (const hz of [55, 110, 440]) {
      await h.loadTone('A', hz, 30, 0.4);
      d.play();
      for (const [st, tempo] of [[0, 0], [3, 0], [-2, 0], [7, 6], [-5, -8]]) {
        d.setPitchSemis(st);
        d.setTempoPct(tempo);
        await h.sleep(400);
        const want = hz * Math.pow(2, st / 12);
        out.push({ hz, st, tempo, got: await h.toneHz(want, 1), want });
      }
      d.pause();
    }
    return out;
  });
  for (const x of r) console.log(`  ${x.hz} Hz ${x.st >= 0 ? '+' : ''}${x.st} st, tempo ${x.tempo}%: ${x.got.toFixed(3)} Hz (want ${x.want.toFixed(3)}, ${((x.got / x.want - 1) * 100).toFixed(4)} %)`);
  for (const x of r) expect(Math.abs(x.got / x.want - 1)).toBeLessThan(1e-4);
});

test('tempo +50 %: key lock keeps 440 Hz and the playhead runs 1.5×; key lock off → 660 Hz', async () => {
  const r = await run(async (h, t) => {
    await t.loadSine('A', 440, 60);
    const d = t.engine.decks.A;
    t.engine.mixer.setCrossfader(-1);
    d.setTempoRange(50);
    d.setTempoPct(50);
    d.play();
    await h.sleep(900);
    const locked = t.dominantFrequency();
    const samples = await h.samplePositions('A', 1500);
    d.setKeyLock(false);
    await h.sleep(900);
    const vinyl = t.dominantFrequency();
    return { locked, vinyl, samples, state: d.getState() };
  });
  // least-squares slope of position vs wall time, and smoothness frame to frame
  const s = r.samples;
  const n = s.length;
  const mt = s.reduce((a, p) => a + p.t, 0) / n;
  const mp = s.reduce((a, p) => a + p.pos, 0) / n;
  const slope = s.reduce((a, p) => a + (p.t - mt) * (p.pos - mp), 0) / s.reduce((a, p) => a + (p.t - mt) ** 2, 0) * 1000;
  const jitter = Math.max(...s.map((p) => Math.abs(p.pos - (mp + ((p.t - mt) * slope) / 1000))));
  console.log(`key lock: ${r.locked.toFixed(2)} Hz; vinyl: ${r.vinyl.toFixed(2)} Hz; playhead speed ${slope.toFixed(4)}× over ${n} frames, max deviation from a straight line ${(jitter * 1000).toFixed(2)} ms`);
  expect(Math.abs(r.locked / 440 - 1)).toBeLessThan(0.02);
  expect(Math.abs(r.vinyl / 660 - 1)).toBeLessThan(0.02);
  expect(Math.abs(slope - 1.5)).toBeLessThan(0.015);
  expect(jitter).toBeLessThan(0.01);
  expect(s.every((p) => Number.isFinite(p.pos))).toBe(true);
  expect(r.state.effectiveSemis).toBeCloseTo(12 * Math.log2(1.5), 9);
});

test('a pitch change while playing is heard within 50 ms', async () => {
  const r = await run(async (h, t) => {
    await t.loadSine('A', 440, 60);
    const d = t.engine.decks.A;
    t.engine.mixer.setCrossfader(-1);
    d.play();
    const out: { from: number; to: number; crossoverMs: number | null; ninetyMs: number | null }[] = [];
    for (const [from, to] of [[0, 12], [12, 0], [0, -12], [-12, 3], [3, 1]]) {
      d.setPitchSemis(from);
      await h.sleep(300);
      const m = await h.pitchLatency(440, from, to);
      out.push({ from, to, crossoverMs: m.crossoverMs, ninetyMs: m.ninetyMs });
    }
    return out;
  });
  for (const x of r) console.log(`  ${x.from} → ${x.to} st: new pitch dominant after ${x.crossoverMs?.toFixed(1)} ms, 90 % after ${x.ninetyMs?.toFixed(1)} ms`);
  for (const x of r) {
    expect(x.crossoverMs).not.toBeNull();
    expect(x.ninetyMs).not.toBeNull();
    expect(x.ninetyMs!).toBeLessThan(50);
  }
});

test('pitch sweeps and jumps are click-free', async () => {
  const r = await run(async (h, t) => {
    await t.loadSine('A', 440, 60);
    const d = t.engine.decks.A;
    t.engine.mixer.setCrossfader(-1);
    d.play();
    await h.sleep(300);
    const baseline = await h.sweepClicks('pitch', [0, 0, 0, 0, 0, 0], 50);
    const steps: number[] = [];
    for (let s = 0; s <= 12; s += 0.25) steps.push(s);
    for (let s = 12; s >= -12; s -= 0.5) steps.push(s);
    const sweep = await h.sweepClicks('pitch', steps, 16);
    const jumps = await h.sweepClicks('pitch', [12, -12, 7, -5, 0, 12, 0], 80);
    d.setPitchSemis(0);
    d.setTempoRange(50);
    const tempo: number[] = [];
    for (let p = 0; p <= 50; p += 2) tempo.push(p);
    for (let p = 50; p >= -50; p -= 4) tempo.push(p);
    const tempoSweep = await h.sweepClicks('tempo', tempo, 16);
    return { baseline, sweep, jumps, tempoSweep };
  });
  console.log(`HF (>6 kHz) worst 3 ms burst vs signal: steady ${r.baseline.toFixed(1)} dB, pitch sweep ${r.sweep.toFixed(1)} dB, ±12 st jumps ${r.jumps.toFixed(1)} dB, tempo sweep ${r.tempoSweep.toFixed(1)} dB`);
  expect(r.sweep).toBeLessThan(-40);
  expect(r.jumps).toBeLessThan(-40);
  expect(r.tempoSweep).toBeLessThan(-40);
});

test('EQ: flat isolator passes pink noise at unity; kill low removes 60 Hz by > 40 dB', async () => {
  const r = await run(async (h, t) => {
    const flat = { low: 1, mid: 1, high: 1 };
    const offline = await h.isolatorOffline(flat);
    const response = await h.isolatorResponse([30, 100, 250, 700, 2500, 6000, 16000], flat);
    // through the whole engine: deck → isolator → filter → faders → limiter
    const e = t.engine;
    e.mixer.setCrossfader(-1);
    await h.loadPink('A', 30, 0.1);
    e.decks.A.play();
    await h.sleep(1000);
    let s = 0;
    for (let i = 0; i < 20; i++) {
      s += t.masterRms() ** 2;
      await h.sleep(60);
    }
    const engineRms = Math.sqrt(s / 20);
    e.decks.A.pause();
    await h.loadTone('A', 60, 30, 0.5);
    e.decks.A.play();
    await h.sleep(700);
    const toneFlat = t.masterRms();
    e.mixer.setChannel('A', { eqLow: -Infinity });
    await h.sleep(800);
    const toneKilled = t.masterRms();
    return { offline, response, engineRms, toneFlat, toneKilled };
  });
  const db = (x: number) => 20 * Math.log10(x);
  console.log(`isolator offline: pink in ${r.offline.inRms} → out ${r.offline.outRms.toFixed(5)} (${db(r.offline.outRms / r.offline.inRms).toFixed(3)} dB); response dB at 30/100/250/700/2.5k/6k/16k Hz: ${r.response.map((x) => x.toFixed(3)).join(' ')}`);
  console.log(`engine: pink 0.1 RMS → master ${r.engineRms.toFixed(5)} (${db(r.engineRms / 0.1).toFixed(3)} dB); 60 Hz flat ${r.toneFlat.toFixed(5)}, low killed ${r.toneKilled.toExponential(3)} (${db(r.toneKilled / r.toneFlat).toFixed(1)} dB)`);
  expect(Math.abs(db(r.offline.outRms / r.offline.inRms))).toBeLessThan(0.1);
  for (const x of r.response) expect(Math.abs(x)).toBeLessThan(0.1);
  expect(Math.abs(db(r.engineRms / 0.1))).toBeLessThan(0.5);
  expect(db(r.toneKilled / r.toneFlat)).toBeLessThan(-40);
});

test('crossfader: −1 silences deck B; smooth center has both decks at −3 dB', async () => {
  const r = await run(async (h, t) => {
    const e = t.engine;
    // masterRms() covers the analyser's 32768-sample window (~0.7 s), so every change is followed
    // by a wait longer than that before measuring.
    const rmsAvg = async () => {
      let s = 0;
      for (let i = 0; i < 8; i++) {
        s += t.masterRms() ** 2;
        await h.sleep(50);
      }
      return Math.sqrt(s / 8);
    };
    await t.loadSine('B', 660, 30);
    e.decks.B.play();
    e.mixer.setCrossfader(1);
    await h.sleep(800);
    const bFull = await rmsAvg();
    e.mixer.setCrossfader(0);
    await h.sleep(800);
    const bCenter = await rmsAvg();
    e.mixer.setCrossfader(-1);
    await h.sleep(800);
    const bAtA = await rmsAvg();
    e.decks.B.pause();
    await t.loadSine('A', 440, 30);
    e.decks.A.play();
    await h.sleep(800);
    const aFull = await rmsAvg();
    e.mixer.setCrossfader(0);
    await h.sleep(800);
    const aCenter = await rmsAvg();
    return { bFull, bCenter, bAtA, aFull, aCenter };
  });
  const db = (x: number) => 20 * Math.log10(x);
  console.log(`B: full ${r.bFull.toFixed(4)}, center ${db(r.bCenter / r.bFull).toFixed(2)} dB, crossfader at A ${r.bAtA.toExponential(2)}; A: center ${db(r.aCenter / r.aFull).toFixed(2)} dB`);
  expect(r.bAtA).toBeLessThan(1e-5);
  expect(Math.abs(db(r.bCenter / r.bFull) + 3.01)).toBeLessThan(0.3);
  expect(Math.abs(db(r.aCenter / r.aFull) + 3.01)).toBeLessThan(0.3);
});

test('a 1-beat loop on a click track keeps the playhead inside the loop', async () => {
  const r = await run(async (h, t) => {
    await h.loadClicks('A', 120, 0.1, 30);
    const d = t.engine.decks.A;
    t.engine.mixer.setCrossfader(-1);
    d.play();
    await h.sleep(1300);
    d.beatLoop(1);
    const loop = d.getState().loop;
    // Audio already handed to the output device can't be recalled, so the heard playhead may run on
    // past the loop end for one device latency (~170 ms in headless Chromium's fake sink, ~10–20 ms
    // on a Mac) before wrapping. Sample after that.
    await h.sleep(400);
    const samples = await h.samplePositions('A', 3000);
    return { loop, samples, errors: h.errors() };
  });
  const { loop, samples } = r;
  expect(loop).not.toBeNull();
  expect(loop!.active).toBe(true);
  expect(loop!.endSec - loop!.startSec).toBeCloseTo(0.5, 9);
  // the loop sits on the grid (beats at 0.1 + n·0.5)
  expect(((loop!.startSec - 0.1) / 0.5) % 1).toBeCloseTo(0, 6);
  const inside = samples.every((p) => p.pos >= loop!.startSec - 1e-6 && p.pos <= loop!.endSec + 1e-6);
  const wraps = samples.filter((p, i) => i > 0 && p.pos < samples[i - 1].pos - 0.2).length;
  console.log(`loop ${loop!.startSec.toFixed(3)}–${loop!.endSec.toFixed(3)} s; ${samples.length} frames, all inside: ${inside}, wraps seen: ${wraps}`);
  expect(inside).toBe(true);
  expect(wraps).toBeGreaterThanOrEqual(4); // ~6 loop passes in 3 s
  expect(samples.every((p) => Number.isFinite(p.pos))).toBe(true);
  expect(r.errors).toEqual([]);
});

test('cue / seek land where the playhead says (scheduling lead covers the node latency)', async () => {
  const r = await run(async (h, t) => {
    t.engine.mixer.setCrossfader(-1);
    const through = await h.playThroughClick();
    const seeks = [await h.seekOntoClick(), await h.seekOntoClick(), await h.seekOntoClick()];
    const cues = [await h.cueOnClick(), await h.cueOnClick(), await h.cueOnClick()];
    const playLatency = await h.playLatency();
    return { through, seeks, cues, playLatency, drift: await (async () => {
      await h.loadSine('A', 440, 30);
      t.engine.decks.A.play();
      await h.sleep(400);
      return h.drift();
    })() };
  });
  console.log(`click heard vs playhead: play-through ${r.through.errorMs.toFixed(2)} ms; seek ${r.seeks.map((s) => s.errorMs.toFixed(2)).join(', ')} ms; cue+play ${r.cues.map((s) => s.errorMs.toFixed(2)).join(', ')} ms (latency ${r.cues.map((s) => s.latencyMs.toFixed(0)).join(', ')} ms); play() → sound ${r.playLatency?.toFixed(1)} ms; node inputTime vs time map ${(r.drift * 1000).toFixed(3)} ms`);
  for (const x of [r.through, ...r.seeks, ...r.cues]) expect(Math.abs(x.errorMs)).toBeLessThan(3);
  expect(Math.abs(r.drift)).toBeLessThan(0.002);
});

test('both decks stretching, EQ’d and filtered at once: no dropouts or clicks', async () => {
  const r = await run(async (h, t) => {
    const e = t.engine;
    // Quiet enough that the sum stays under the limiter threshold (a slammed limiter adds HF of its own).
    await h.loadTone('A', 440, 30, 0.2);
    await h.loadTone('B', 330, 30, 0.2);
    const a = e.decks.A;
    const b = e.decks.B;
    a.setTempoRange(16);
    b.setTempoRange(16);
    a.setPitchSemis(5);
    a.setTempoPct(6);
    b.setPitchSemis(-3.5);
    b.setTempoPct(-4);
    e.mixer.setChannel('A', { filter: -0.4, eqHigh: -6 });
    e.mixer.setChannel('B', { eqHigh: -Infinity, eqLow: 4, filter: 0.3 });
    a.play();
    b.play();
    await h.sleep(500);
    return h.glitchScan(4);
  });
  console.log(`two decks: ${r.gaps} gaps, worst HF burst ${r.hfDb.toFixed(1)} dB, rms ${r.rms.toFixed(3)}`);
  expect(r.gaps).toBe(0);
  expect(r.hfDb).toBeLessThan(-40);
  expect(r.rms).toBeGreaterThan(0.03);
});

test('output routing: main and cue devices can be set and cleared', async () => {
  const r = await run(async (h, t) => {
    const out: string[] = [];
    for (const step of [() => t.engine.setMainOutput('default'), () => t.engine.setCueOutput('default'), () => t.engine.setCueOutput(null)]) {
      try {
        await step();
        out.push('ok');
      } catch (err) {
        out.push(`error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return out;
  });
  console.log('routing:', r.join(', '));
  expect(r).toEqual(['ok', 'ok', 'ok']);
});

test('deck logic on the real engine: CDJ cue, hot cues, sync, key sync', async () => {
  const r = await run(async (h, t) => {
    const e = t.engine;
    const A = e.decks.A;
    const B = e.decks.B;
    const out: Record<string, unknown> = {};
    // --- CDJ cue (quantize on, 120 BPM grid from 0.1 s)
    await h.loadClicks('A', 120, 0.1, 60);
    A.seek(5.27);
    await h.sleep(50);
    A.cueDown(); // paused away from the cue point → set it (snapped to 5.1)
    A.cueUp();
    out.cueSet = A.getState().cuePointSec;
    A.cueDown(); // paused at the cue point → preview while held
    out.previewPlaying = A.getState().playing;
    await h.sleep(300);
    A.cueUp(); // release → back to cue, paused
    // the heard playhead follows the audio, which stops after the scheduling lead + device latency
    await h.sleep(400);
    out.afterRelease = { playing: A.getState().playing, pos: A.getPosition() };
    A.play();
    await h.sleep(300);
    A.cueDown(); // playing → back to cue and stop
    A.cueUp();
    await h.sleep(400);
    out.cueWhilePlaying = { playing: A.getState().playing, pos: A.getPosition() };
    // --- hot cues
    A.seek(10.33);
    await h.sleep(50);
    A.hotCue(2); // empty → set at 10.1 (quantized)
    A.seek(20);
    await h.sleep(50);
    A.hotCue(2); // set → jump
    await h.sleep(400);
    out.hotCue = { cues: A.getState().hotCues, pos: A.getPosition() };
    A.deleteHotCue(2);
    out.hotCueDeleted = A.getState().hotCues.length;
    // --- sync: B at 126 BPM (grid from 0.3 s) to A at 120 BPM, both playing
    await h.loadClicks('B', 126, 0.3, 60);
    A.seek(12.0);
    B.seek(20.0);
    A.play();
    B.play();
    await h.sleep(500);
    B.syncTo(A);
    await h.sleep(300);
    const ctx = e.context;
    const now = ctx.currentTime;
    const pa = (A as unknown as { positionAtContextTime(t: number): number }).positionAtContextTime(now);
    const pb = (B as unknown as { positionAtContextTime(t: number): number }).positionAtContextTime(now);
    const phase = (p: number, first: number, bpm: number) => {
      const b = (p - first) / (60 / bpm);
      return b - Math.floor(b);
    };
    out.sync = { tempoPct: B.getState().tempoPct, effectiveBpm: B.getState().effectiveBpm, phaseA: phase(pa, 0.1, 120), phaseB: phase(pb, 0.3, 126) };
    // phases must stay locked while both play
    await h.sleep(2000);
    const now2 = ctx.currentTime;
    out.syncLater = {
      phaseA: phase((A as unknown as { positionAtContextTime(t: number): number }).positionAtContextTime(now2), 0.1, 120),
      phaseB: phase((B as unknown as { positionAtContextTime(t: number): number }).positionAtContextTime(now2), 0.3, 126),
    };
    // --- key sync: A in C major shifted +2 (heard D major), B in E major
    A.setAnalysis({ version: 1, bpm: 120, firstBeatSec: 0.1, key: { tonic: 0, mode: 'major', camelot: '8B', confidence: 0.5 } });
    B.setAnalysis({ version: 1, bpm: 126, firstBeatSec: 0.3, key: { tonic: 4, mode: 'major', camelot: '12B', confidence: 0.5 } });
    A.setPitchSemis(2);
    B.keySyncTo(A);
    out.keySync = { pitch: B.getState().pitchSemis, effectiveKey: B.getState().effectiveKey, otherKey: A.getState().effectiveKey };
    A.pause();
    B.pause();
    out.errors = h.errors();
    return out;
  });
  console.log('deck logic:', JSON.stringify(r));
  expect(r.cueSet).toBeCloseTo(5.1, 9);
  expect(r.previewPlaying).toBe(true);
  expect(r.afterRelease).toEqual({ playing: false, pos: expect.closeTo(5.1, 6) });
  expect(r.cueWhilePlaying).toEqual({ playing: false, pos: expect.closeTo(5.1, 6) });
  const hc = r.hotCue as { cues: { index: number; timeSec: number }[]; pos: number };
  expect(hc.cues).toEqual([{ index: 2, timeSec: expect.closeTo(10.1, 9) }]);
  expect(hc.pos).toBeCloseTo(10.1, 6);
  expect(r.hotCueDeleted).toBe(0);
  const sync = r.sync as { tempoPct: number; effectiveBpm: number; phaseA: number; phaseB: number };
  expect(sync.tempoPct).toBeCloseTo((120 / 126 - 1) * 100, 9);
  expect(sync.effectiveBpm).toBeCloseTo(120, 9);
  const dphase = (a: number, b: number) => Math.abs(a - b - Math.round(a - b));
  // phase difference in seconds at 120 BPM
  expect(dphase(sync.phaseA, sync.phaseB) * 0.5).toBeLessThan(0.001);
  const later = r.syncLater as { phaseA: number; phaseB: number };
  expect(dphase(later.phaseA, later.phaseB) * 0.5).toBeLessThan(0.001);
  const ks = r.keySync as { pitch: number; effectiveKey: { camelot: string }; otherKey: { camelot: string } };
  expect(ks.otherKey.camelot).toBe('10B');
  expect(ks.pitch).toBeCloseTo(-2, 9);
  expect(ks.effectiveKey.camelot).toBe('10B');
  expect(r.errors).toEqual([]);
});

test('analysis worker runs in the browser (Vite-bundled module worker)', async () => {
  const r = await run(async (h) => h.analyzeClicks(120, 0.25, 30));
  console.log('analysis:', JSON.stringify(r));
  expect(Math.abs(r.analysis!.bpm! - 120)).toBeLessThanOrEqual(0.05);
  expect(Math.abs(r.analysis!.firstBeatSec! - 0.25)).toBeLessThanOrEqual(0.01);
  expect(r.binsPerSecond).toBe(150);
  expect(r.waveformLength).toBe(30 * 150);
});

test('recorder produces webm/opus', async () => {
  const r = await run(async (h, t) => {
    await t.loadSine('A', 440, 10);
    t.engine.decks.A.play();
    t.engine.startRecording();
    const rec = t.engine.getRecorderState();
    await h.sleep(1200);
    const blob = await t.engine.stopRecording();
    return { size: blob.size, type: blob.type, recording: rec.recording, after: t.engine.getRecorderState().recording };
  });
  console.log('recording:', JSON.stringify(r));
  expect(r.recording).toBe(true);
  expect(r.after).toBe(false);
  expect(r.type).toContain('webm');
  expect(r.size).toBeGreaterThan(1000);
});

test('no console errors or page errors during the run', async () => {
  expect(consoleErrors).toEqual([]);
});

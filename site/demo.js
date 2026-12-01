// The hero demo: two loops at 122 BPM. Deck A is in D major (10B), deck B in E minor (9A).
// Deck B plays through the same patched Signalsmith Stretch build the app uses, so moving its
// pitch changes key while it stays on deck A's beat. KEY SYNC uses the app's key-sync rule.

// ---------- key math (ported from the app: src/renderer/audio/keys.ts, state/music.ts) ----------
const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const mod = (n, m) => ((n % m) + m) % m;

function camelotCode(tonic, mode) {
  const majorTonic = mode === 'major' ? mod(tonic, 12) : mod(tonic + 3, 12);
  return `${mod(majorTonic * 7 + 7, 12) + 1}${mode === 'major' ? 'B' : 'A'}`;
}
const parseCamelot = (code) => ({ num: Number(code.slice(0, -1)), letter: code.slice(-1) });
const keyName = (tonic, mode) => NOTE_NAMES[mod(tonic, 12)] + (mode === 'minor' ? 'm' : '');
const keyLongName = (tonic, mode) => `${NOTE_NAMES[mod(tonic, 12)]} ${mode}`;

function camelotRelation(a, b) {
  const x = parseCamelot(a);
  const y = parseCamelot(b);
  if (x.num === y.num) return x.letter === y.letter ? 'same' : 'compatible';
  if (x.letter !== y.letter) return null;
  const d = mod(x.num - y.num, 12);
  return d === 1 || d === 11 ? 'compatible' : null;
}

// Camelot wheel hues, 1..12. Minor (A) is deeper, major (B) lighter, like the printed wheel.
const CAMELOT_HUES = [168, 138, 96, 54, 32, 12, 348, 320, 290, 258, 224, 194];
function camelotColor(code, alpha = 1) {
  const c = parseCamelot(code);
  const h = CAMELOT_HUES[c.num - 1];
  return c.letter === 'A' ? `hsla(${h}, 72%, 56%, ${alpha})` : `hsla(${h}, 82%, 70%, ${alpha})`;
}

/** Smallest shift (|shift| ≤ 6) that puts `mine` in the same or a compatible key as `other`. */
function keySyncShift(mine, other) {
  const otherCode = camelotCode(other.tonic, other.mode);
  let best = null;
  for (let shift = -6; shift <= 6; shift++) {
    const rel = camelotRelation(camelotCode(mine.tonic + shift, mine.mode), otherCode);
    if (!rel) continue;
    const same = rel === 'same';
    if (!best || Math.abs(shift) < Math.abs(best.shift) || (Math.abs(shift) === Math.abs(best.shift) && same && !best.same)) {
      best = { shift, same };
    }
  }
  return best.shift;
}

const KEY_A = { tonic: 2, mode: 'major' }; // D major, 10B
const KEY_B = { tonic: 4, mode: 'minor' }; // E minor, 9A
const CODE_A = camelotCode(KEY_A.tonic, KEY_A.mode);

// ---------- the loops ----------
const BPM = 122;
const BEAT = 60 / BPM;
const BARS = 4;
const LOOP_SEC = BARS * 4 * BEAT;
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Deck A: Bm G D A (vi IV I V in D). Deck B: Em C G D (i VI III VII in E minor).
// Shifted −5 st, deck B's progression becomes Bm G D A: the same chords as deck A.
const A_PAD = [[59, 62, 66], [55, 59, 62], [57, 62, 66], [57, 61, 64]];
const A_BASS = [47, 43, 50, 45];
const B_ARP = [[64, 67, 71, 76], [60, 64, 67, 72], [67, 71, 74, 79], [62, 66, 69, 74]];
const ARP_ORDER = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 3, 2, 1, 2];

function noiseBuffer(ctx, sec) {
  const buf = ctx.createBuffer(1, Math.ceil(sec * ctx.sampleRate), ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < d.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    d[i] = (seed / 0x3fffffff) - 1;
  }
  return buf;
}

function renderDeckA(ctx) {
  const out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(ctx.destination);
  const noise = noiseBuffer(ctx, 0.5);

  // Pad bus, ducked on every beat (sidechain feel).
  const padBus = ctx.createGain();
  const padLp = ctx.createBiquadFilter();
  padLp.type = 'lowpass';
  padLp.frequency.value = 1900;
  padLp.Q.value = 0.6;
  padBus.connect(padLp).connect(out);
  for (let b = 0; b < BARS * 4; b++) {
    const t = b * BEAT;
    padBus.gain.setValueAtTime(0.25, t);
    padBus.gain.linearRampToValueAtTime(1, t + BEAT * 0.55);
  }

  for (let bar = 0; bar < BARS; bar++) {
    const t0 = bar * 4 * BEAT;
    const t1 = t0 + 4 * BEAT;
    for (const note of A_PAD[bar]) {
      for (const detune of [-8, 8]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = midiHz(note);
        o.detune.value = detune;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.035, t0 + 0.04);
        g.gain.setValueAtTime(0.035, t1 - 0.05);
        g.gain.linearRampToValueAtTime(0, t1);
        o.connect(g).connect(padBus);
        o.start(t0);
        o.stop(t1);
      }
    }
    // Offbeat house bass.
    for (let e = 0; e < 4; e++) {
      const t = t0 + (e + 0.5) * BEAT;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = midiHz(A_BASS[bar]);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 4;
      lp.frequency.setValueAtTime(900, t);
      lp.frequency.exponentialRampToValueAtTime(160, t + 0.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.28, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, t + BEAT * 0.45);
      o.connect(lp).connect(g).connect(out);
      o.start(t);
      o.stop(t + BEAT * 0.5);
    }
  }

  for (let b = 0; b < BARS * 4; b++) {
    const t = b * BEAT;
    // Kick
    const k = ctx.createOscillator();
    k.frequency.setValueAtTime(160, t);
    k.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    const kg = ctx.createGain();
    kg.gain.setValueAtTime(1, t);
    kg.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    k.connect(kg).connect(out);
    k.start(t);
    k.stop(t + 0.4);
    // Open hat on the offbeat
    hit(ctx, noise, out, t + BEAT / 2, 'highpass', 7500, 0.16, 0.11);
    // Clap on 2 and 4
    if (b % 2 === 1) {
      for (const d of [0, 0.011, 0.023]) hit(ctx, noise, out, t + d, 'bandpass', 1400, 0.4, d === 0.023 ? 0.14 : 0.012);
    }
  }
}

function hit(ctx, noise, out, t, type, freq, level, decay) {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = type === 'bandpass' ? 1.2 : 0.7;
  const g = ctx.createGain();
  g.gain.setValueAtTime(level, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + decay);
  s.connect(f).connect(g).connect(out);
  s.start(t);
  s.stop(t + decay + 0.02);
}

function renderDeckB(ctx) {
  const out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(ctx.destination);
  // Dotted-eighth stereo delay.
  const send = ctx.createGain();
  send.gain.value = 0.32;
  const dl = ctx.createDelay(2);
  const dr = ctx.createDelay(2);
  dl.delayTime.value = BEAT * 0.75;
  dr.delayTime.value = BEAT * 0.5;
  const fb = ctx.createGain();
  fb.gain.value = 0.35;
  const pan = ctx.createChannelMerger(2);
  send.connect(dl);
  send.connect(dr);
  dl.connect(fb).connect(dl);
  dl.connect(pan, 0, 0);
  dr.connect(pan, 0, 1);
  pan.connect(out);

  const step = BEAT / 4;
  for (let bar = 0; bar < BARS; bar++) {
    for (let i = 0; i < 16; i++) {
      const t = (bar * 16 + i) * step;
      const note = B_ARP[bar][ARP_ORDER[i]];
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 3;
      lp.frequency.setValueAtTime(4200, t);
      lp.frequency.exponentialRampToValueAtTime(700, t + 0.16);
      const g = ctx.createGain();
      const accent = i % 4 === 0 ? 0.2 : 0.13;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(accent, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      for (const [type, det] of [['square', -5], ['sawtooth', 5]]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = midiHz(note);
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(t + 0.26);
      }
      lp.connect(g);
      g.connect(out);
      g.connect(send);
    }
  }
}

/** Render one deck to a seamless loop: anything ringing past the end is folded onto the start. */
async function renderLoop(sampleRate, draw) {
  const n = Math.round(LOOP_SEC * sampleRate);
  const tail = Math.round(1.5 * sampleRate);
  const ctx = new OfflineAudioContext(2, n + tail, sampleRate);
  draw(ctx);
  const rendered = await ctx.startRendering();
  const chans = [0, 1].map((c) => {
    const src = rendered.getChannelData(c);
    const out = new Float32Array(n);
    out.set(src.subarray(0, n));
    for (let i = 0; i < tail; i++) out[i] += src[n + i];
    return out;
  });
  let peak = 0;
  for (const ch of chans) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(ch[i]));
  const k = 0.8 / peak;
  for (const ch of chans) for (let i = 0; i < n; i++) ch[i] *= k;
  return chans;
}

const loopCache = new Map();
function loopsAt(sampleRate) {
  if (!loopCache.has(sampleRate)) {
    loopCache.set(sampleRate, Promise.all([renderLoop(sampleRate, renderDeckA), renderLoop(sampleRate, renderDeckB)]));
  }
  return loopCache.get(sampleRate);
}

// ---------- UI ----------
const $ = (id) => document.getElementById(id);
const rig = $('rig');
const strip = $('strip');
const needle = $('needle');
const pitchValue = $('pitch-value');
const badgeB = $('badge-b');
const badgeBSmall = $('badge-b-small');
const statusEl = $('status');
const playBtn = $('play');
const syncBtn = $('keysync');
const xfader = $('xfader');
const playhead = $('playhead');

let shift = 0;
const cells = [];

function paintBadge(el, tonic, mode) {
  const code = camelotCode(tonic, mode);
  el.querySelector('b').textContent = keyName(tonic, mode);
  el.querySelector('span').textContent = code;
  el.style.backgroundColor = camelotColor(code);
}
paintBadge($('badge-a'), KEY_A.tonic, KEY_A.mode);

function buildStrip() {
  const scale = $('strip-scale');
  for (let s = -12; s <= 12; s++) {
    const code = camelotCode(KEY_B.tonic + s, KEY_B.mode);
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.textContent = code;
    cell.dataset.code = code;
    if (camelotRelation(code, CODE_A)) cell.classList.add('fits');
    strip.insertBefore(cell, needle);
    cells.push(cell);
    const label = document.createElement('span');
    if (s % 6 === 0) {
      label.textContent = s === 0 ? '0' : (s > 0 ? `+${s}` : `−${-s}`);
      label.className = 'tick';
    }
    scale.appendChild(label);
  }
}

function formatShift(v) {
  const r = Math.round(v * 100) / 100;
  if (r === 0) return '±0.00';
  return (r > 0 ? '+' : '−') + Math.abs(r).toFixed(2);
}

function render() {
  const whole = Math.round(shift);
  const tonic = KEY_B.tonic + whole;
  const code = camelotCode(tonic, KEY_B.mode);
  pitchValue.firstChild.textContent = formatShift(shift);
  paintBadge(badgeB, tonic, KEY_B.mode);
  paintBadge(badgeBSmall, tonic, KEY_B.mode);
  cells.forEach((cell, i) => {
    const here = i - 12 === whole;
    cell.classList.toggle('here', here);
    cell.style.backgroundColor = camelotColor(cell.dataset.code, here ? 1 : cell.classList.contains('fits') ? 0.3 : 0.16);
  });
  needle.style.left = `${((shift + 12.5) / 25) * 100}%`;
  strip.setAttribute('aria-valuenow', shift.toFixed(2));
  strip.setAttribute('aria-valuetext', `${formatShift(shift)} semitones, ${keyLongName(tonic, KEY_B.mode)}`);
  const synced = camelotRelation(code, CODE_A) !== null && Math.abs(shift - whole) < 0.005;
  syncBtn.classList.toggle('is-on', synced);
}

function setShift(v, { announce = false } = {}) {
  shift = Math.max(-12, Math.min(12, Math.round(v * 100) / 100));
  render();
  engine?.setPitch(shift);
  if (announce) {
    const whole = Math.round(shift);
    const tonic = KEY_B.tonic + whole;
    const code = camelotCode(tonic, KEY_B.mode);
    const rel = camelotRelation(code, CODE_A);
    statusEl.classList.remove('is-error');
    statusEl.textContent = rel
      ? `Deck B is at ${formatShift(shift)} st: ${keyLongName(tonic, KEY_B.mode)} (${code}), which fits deck A's D major (10B). Same tempo, same beat.`
      : `Deck B is at ${formatShift(shift)} st: ${keyLongName(tonic, KEY_B.mode)} (${code}). That clashes with deck A's D major (10B).`;
  }
}

// Pointer: drag anywhere on the strip. Whole semitones are magnetic within 8 cents.
function valueAt(clientX) {
  const r = strip.getBoundingClientRect();
  let v = ((clientX - r.left) / r.width) * 25 - 12.5;
  const near = Math.round(v);
  if (Math.abs(v - near) < 0.08) v = near;
  return v;
}
strip.addEventListener('pointerdown', (e) => {
  strip.setPointerCapture(e.pointerId);
  strip.classList.add('is-dragging');
  setShift(valueAt(e.clientX));
});
strip.addEventListener('pointermove', (e) => {
  if (strip.hasPointerCapture(e.pointerId)) setShift(valueAt(e.clientX));
});
const endDrag = (e) => {
  if (!strip.hasPointerCapture(e.pointerId)) return;
  strip.releasePointerCapture(e.pointerId);
  strip.classList.remove('is-dragging');
  setShift(shift, { announce: true });
};
strip.addEventListener('pointerup', endDrag);
strip.addEventListener('pointercancel', endDrag);
strip.addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 0.1 : 1;
  const map = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step };
  if (e.key in map) setShift(shift + map[e.key], { announce: true });
  else if (e.key === 'Home') setShift(-12, { announce: true });
  else if (e.key === 'End') setShift(12, { announce: true });
  else return;
  e.preventDefault();
});

document.querySelectorAll('[data-step]').forEach((b) => {
  b.addEventListener('click', () => setShift(shift + Number(b.dataset.step), { announce: true }));
});
document.querySelector('[data-reset]').addEventListener('click', () => setShift(0, { announce: true }));
syncBtn.addEventListener('click', () => {
  setShift(keySyncShift(KEY_B, KEY_A), { announce: true });
});

// ---------- waveforms ----------
function drawWave(canvas, chans, color) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  const [l, r] = chans;
  const per = l.length / w;
  const mid = h / 2;
  g.fillStyle = color;
  for (let x = 0; x < w; x++) {
    let peak = 0;
    const from = Math.floor(x * per);
    const to = Math.floor((x + 1) * per);
    for (let i = from; i < to; i += 4) peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    const y = Math.max(1, peak * (mid - 4));
    g.fillRect(x, mid - y, 0.85, y * 2);
  }
  // Beat ticks
  g.fillStyle = 'rgba(231,233,240,0.16)';
  for (let b = 0; b <= BARS * 4; b++) g.fillRect(Math.round((b / (BARS * 4)) * w), 0, 1, b % 4 === 0 ? h : 6);
}

let drawn = null;
function drawWaves(loops) {
  drawn = loops;
  drawWave($('wave-a'), loops[0], '#8ea2ff');
  drawWave($('wave-b'), loops[1], '#ff9a76');
}
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => drawn && drawWaves(drawn), 120);
});

// ---------- audio engine ----------
let engine = null;
let starting = null;

async function createEngine() {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const resumed = ctx.resume();
  const [{ default: SignalsmithStretch }, loops] = await Promise.all([
    import('./vendor/signalsmith-stretch.js'),
    loopsAt(ctx.sampleRate),
  ]);
  await resumed;
  const n = loops[0][0].length;
  const loopEnd = n / ctx.sampleRate;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.1;
  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(limiter).connect(ctx.destination);

  const gainA = ctx.createGain();
  const gainB = ctx.createGain();
  gainA.connect(master);
  gainB.connect(master);

  const bufA = ctx.createBuffer(2, n, ctx.sampleRate);
  bufA.copyToChannel(loops[0][0], 0);
  bufA.copyToChannel(loops[0][1], 1);

  const stretch = await SignalsmithStretch(ctx);
  await stretch.configure({ blockMs: 90, intervalMs: 22.5 });
  await stretch.addBuffers([loops[1][0].slice(), loops[1][1].slice()]);
  stretch.connect(gainB);
  const latency = await stretch.latency();

  let srcA = null;
  let startAt = 0;

  const e = {
    ctx,
    loopEnd,
    get startAt() { return startAt; },
    playing: false,
    play() {
      // Both decks start at the same context time; the stretch node compensates for its own latency.
      startAt = ctx.currentTime + latency + 0.08;
      srcA = ctx.createBufferSource();
      srcA.buffer = bufA;
      srcA.loop = true;
      srcA.loopEnd = loopEnd;
      srcA.connect(gainA);
      srcA.start(startAt);
      stretch.schedule({ output: startAt, input: 0, active: true, rate: 1, semitones: shift, loopStart: 0, loopEnd });
      e.playing = true;
    },
    stop() {
      srcA?.stop();
      srcA = null;
      stretch.schedule({ output: ctx.currentTime, active: false });
      e.playing = false;
    },
    setPitch(semitones) {
      if (!e.playing) return;
      // If the start is still pending, change it in place rather than discarding it.
      stretch.schedule({ output: Math.max(ctx.currentTime, startAt), semitones });
    },
    setCrossfade(x) {
      const p = ((x + 1) / 2) * (Math.PI / 2);
      const t = ctx.currentTime;
      gainA.gain.setTargetAtTime(Math.cos(p), t, 0.01);
      gainB.gain.setTargetAtTime(Math.sin(p), t, 0.01);
    },
  };
  e.setCrossfade(Number(xfader.value));
  return e;
}

function setPlayingUi(on) {
  rig.classList.toggle('is-playing', on);
  playBtn.setAttribute('aria-pressed', String(on));
  playBtn.querySelector('span').textContent = on ? 'Stop' : 'Play';
  playBtn.querySelector('svg').innerHTML = on
    ? '<rect x="6" y="5" width="4.5" height="14" rx="1"/><rect x="13.5" y="5" width="4.5" height="14" rx="1"/>'
    : '<path d="M7 4.5v15l12.5-7.5z"/>';
}

function tick() {
  if (!engine?.playing) return;
  const t = engine.ctx.currentTime - engine.startAt;
  const frac = t < 0 ? 0 : (t % engine.loopEnd) / engine.loopEnd;
  const canvas = $('wave-a');
  playhead.style.transform = `translateX(${frac * canvas.clientWidth}px)`;
  requestAnimationFrame(tick);
}

playBtn.addEventListener('click', async () => {
  if (engine?.playing) {
    engine.stop();
    setPlayingUi(false);
    return;
  }
  try {
    if (!engine) {
      playBtn.disabled = true;
      statusEl.classList.remove('is-error');
      statusEl.textContent = 'Starting the audio engine…';
      starting ??= createEngine();
      engine = await starting;
      statusEl.textContent = 'Both decks are playing on the same beat. Now press KEY SYNC, or drag the strip.';
    }
    engine.play();
    setPlayingUi(true);
    requestAnimationFrame(tick);
  } catch (err) {
    starting = null;
    statusEl.classList.add('is-error');
    statusEl.textContent = `The audio demo couldn't start in this browser: ${err?.message || err}`;
    throw err;
  } finally {
    playBtn.disabled = false;
  }
});

xfader.addEventListener('input', () => engine?.setCrossfade(Number(xfader.value)));
xfader.addEventListener('dblclick', () => {
  xfader.value = '0';
  engine?.setCrossfade(0);
});

buildStrip();
render();
// Waveforms render ahead of time at 48 kHz; playback renders again at the device rate if it differs.
const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
idle(() => loopsAt(48000).then(drawWaves));

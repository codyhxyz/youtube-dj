// DSP primitives for analysis: biquads (RBJ cookbook), decimation, mono mix, radix-2 FFT.
// Pure functions over typed arrays; no DOM, so they run in the worker and in vitest (Node).

export type BiquadType = 'lowpass' | 'highpass';

export interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** RBJ cookbook coefficients (normalised by a0). Q is linear (0.7071 = Butterworth). */
export function biquad(type: BiquadType, hz: number, sr: number, q = Math.SQRT1_2): BiquadCoeffs {
  const w = (2 * Math.PI * hz) / sr;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const k = type === 'lowpass' ? (1 - cw) / 2 : (1 + cw) / 2;
  const b1 = type === 'lowpass' ? 1 - cw : -(1 + cw);
  return { b0: k / a0, b1: b1 / a0, b2: k / a0, a1: (-2 * cw) / a0, a2: (1 - alpha) / a0 };
}

/** Filter `x` into `out` (may be the same array). Direct form II transposed. */
export function filter(c: BiquadCoeffs, x: Float32Array, out: Float32Array = new Float32Array(x.length)): Float32Array {
  const { b0, b1, b2, a1, a2 } = c;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    out[i] = y;
  }
  return out;
}

/** Q values of the second-order sections of a Butterworth filter of the given (even) order. */
export function butterworthQs(order: number): number[] {
  const qs: number[] = [];
  for (let k = 0; k < order / 2; k++) qs.push(1 / (2 * Math.sin(((2 * k + 1) * Math.PI) / (2 * order))));
  return qs;
}

export function cascade(type: BiquadType, hz: number, sr: number, order: number, x: Float32Array): Float32Array {
  let y: Float32Array = x;
  for (const q of butterworthQs(order)) y = filter(biquad(type, hz, sr, q), y, y === x ? new Float32Array(x.length) : y);
  return y;
}

/** Average of all channels. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) throw new Error('No channels to analyse');
  const n = channels[0].length;
  const out = new Float32Array(n);
  const g = 1 / channels.length;
  for (const ch of channels) {
    if (ch.length !== n) throw new Error('Channels have different lengths');
    for (let i = 0; i < n; i++) out[i] += ch[i] * g;
  }
  return out;
}

/** Low-pass (6th-order Butterworth at 0.375·new rate) and keep every `factor`-th sample. */
export function decimate(x: Float32Array, sr: number, factor: number): { data: Float32Array; sampleRate: number } {
  if (!Number.isInteger(factor) || factor < 1) throw new Error(`Bad decimation factor ${factor}`);
  if (factor === 1) return { data: x, sampleRate: sr };
  const newSr = sr / factor;
  const lp = cascade('lowpass', 0.375 * newSr, sr, 6, x);
  const out = new Float32Array(Math.floor(x.length / factor));
  for (let i = 0; i < out.length; i++) out[i] = lp[i * factor];
  return { data: out, sampleRate: newSr };
}

/** In-place iterative radix-2 complex FFT of size n (power of two), with cached tables. */
export class FFT {
  readonly n: number;
  private rev: Uint32Array;
  private cos: Float64Array;
  private sin: Float64Array;

  constructor(n: number) {
    if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`FFT size ${n} is not a power of two`);
    this.n = n;
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / n);
    }
  }

  transform(re: Float64Array, im: Float64Array): void {
    const n = this.n;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step];
          const wi = this.sin[k * step];
          const a = start + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
  }
}

export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

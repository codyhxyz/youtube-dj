// Records the first channel of whatever is connected, tagged with the render frame it started at.
class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = null;
    this.pos = 0;
    this.startFrame = 0;
    this.port.onmessage = (e) => {
      if (e.data.cmd === 'start') {
        this.buf = new Float32Array(Math.ceil(e.data.seconds * sampleRate));
        this.pos = 0;
        this.startFrame = -1;
      } else if (e.data.cmd === 'stop') {
        const out = this.buf ? this.buf.subarray(0, this.pos) : new Float32Array(0);
        this.port.postMessage({ startTime: this.startFrame / sampleRate, samples: out }, [out.buffer]);
        this.buf = null;
      }
    };
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (this.buf && ch) {
      if (this.startFrame < 0) this.startFrame = currentFrame;
      const n = Math.min(ch.length, this.buf.length - this.pos);
      this.buf.set(ch.subarray(0, n), this.pos);
      this.pos += n;
    }
    return true;
  }
}
registerProcessor('tap', Tap);

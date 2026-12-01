declare module 'signalsmith-stretch' {
  export interface StretchSchedule {
    /** AudioContext time at which this change is heard (the node compensates its own latency). */
    output?: number;
    active?: boolean;
    input?: number;
    rate?: number;
    semitones?: number;
    tonalityHz?: number;
    formantSemitones?: number;
    formantCompensation?: boolean;
    formantBaseHz?: number;
    loopStart?: number;
    loopEnd?: number;
  }
  /** A time-map segment as stored by the worklet (what schedule()/start() resolve to). */
  export interface StretchSegment extends Required<Omit<StretchSchedule, 'output'>> {
    output: number;
  }
  // Every method below is a message round-trip to the AudioWorklet and resolves when it has run there.
  export interface SignalsmithStretchNode extends AudioWorkletNode {
    inputTime: number;
    setUpdateInterval(seconds: number, callback?: (inputTime: number) => void): Promise<void>;
    schedule(change: StretchSchedule): Promise<StretchSegment>;
    start(when?: number, offset?: number, duration?: number, rate?: number, semitones?: number): Promise<StretchSegment>;
    stop(when?: number): Promise<StretchSegment>;
    /** Appends one buffer per channel. The optional second argument is a postMessage transfer list. */
    addBuffers(buffers: Float32Array[], transfer?: Transferable[]): Promise<number>;
    dropBuffers(toSeconds?: number): Promise<{ start: number; end: number }>;
    /** Input + output latency, seconds. */
    latency(): Promise<number>;
    configure(config: { blockMs?: number | null; intervalMs?: number; splitComputation?: boolean; preset?: 'default' | 'cheaper' }): Promise<void>;
  }
  interface SignalsmithStretchFactory {
    (context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<SignalsmithStretchNode>;
    /** URL of the worklet module. When unset the library builds a blob: URL (needs `script-src blob:`). */
    moduleUrl?: string;
  }
  const SignalsmithStretch: SignalsmithStretchFactory;
  export default SignalsmithStretch;
}

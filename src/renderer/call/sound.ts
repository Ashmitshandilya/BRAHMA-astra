import { HEARING_RATE } from '@shared/voice';
import frames from './frames.worklet?worker&url';

/** How loud a piece of sound is, from 0 to 1, on a scale that suits a voice. */
function loudness(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / samples.length) * 6);
}

/** The microphone. The browser takes Brahma's own voice out of it, so it can listen while it speaks. */
export class Mic {
  muted = false;
  level = 0;

  private constructor(
    private stream: MediaStream,
    private context: AudioContext,
  ) {}

  static async open(onSound: (samples: Float32Array) => void): Promise<Mic> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const context = new AudioContext({ sampleRate: HEARING_RATE });
    const mic = new Mic(stream, context);
    await context.audioWorklet.addModule(frames);
    const cutter = new AudioWorkletNode(context, 'frames');
    cutter.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      mic.level = mic.muted ? 0 : loudness(data);
      if (!mic.muted) onSound(data);
    };
    // Connected to the loudspeaker only to keep it running. It never lets any sound through.
    context.createMediaStreamSource(stream).connect(cutter).connect(context.destination);
    return mic;
  }

  close(): void {
    for (const track of this.stream.getTracks()) track.stop();
    void this.context.close();
  }
}

/** Plays Brahma's sentences one after the other, without a gap. */
export class Speaker {
  private context = new AudioContext();
  private volume = this.context.createGain();
  private meter = this.context.createAnalyser();
  private reading = new Float32Array(512);
  private playing = new Set<AudioBufferSourceNode>();
  private free = 0;

  constructor() {
    this.meter.fftSize = 512;
    this.volume.connect(this.meter).connect(this.context.destination);
  }

  get level(): number {
    if (this.playing.size === 0) return 0;
    this.meter.getFloatTimeDomainData(this.reading);
    return loudness(this.reading);
  }

  play(samples: Float32Array<ArrayBuffer>, rate: number, onStart: (seconds: number) => void, onEnd: () => void): void {
    const buffer = this.context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = new AudioBufferSourceNode(this.context, { buffer });
    source.connect(this.volume);
    const start = Math.max(this.context.currentTime + 0.02, this.free);
    this.free = start + buffer.duration;
    source.start(start);
    const waiting = setTimeout(() => onStart(buffer.duration), (start - this.context.currentTime) * 1000);
    source.onended = () => {
      clearTimeout(waiting);
      if (this.playing.delete(source)) onEnd();
    };
    this.playing.add(source);
  }

  /** Quieter while someone else may be speaking. */
  duck(on: boolean): void {
    this.volume.gain.setTargetAtTime(on ? 0.3 : 1, this.context.currentTime, 0.06);
  }

  hush(): void {
    const stopping = [...this.playing];
    this.playing.clear();
    this.volume.gain.setTargetAtTime(0, this.context.currentTime, 0.03);
    for (const source of stopping) source.stop(this.context.currentTime + 0.15);
    this.volume.gain.setTargetAtTime(1, this.context.currentTime + 0.16, 0.01);
    this.free = this.context.currentTime + 0.18;
  }

  close(): void {
    void this.context.close();
  }
}

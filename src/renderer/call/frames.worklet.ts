import { FRAME } from '@shared/voice';

/* Runs on the audio thread. It cuts the microphone's sound into pieces of the size the engine listens to. */

declare const registerProcessor: (name: string, processor: new () => unknown) => void;
declare const AudioWorkletProcessor: new () => { port: MessagePort };

class Frames extends AudioWorkletProcessor {
  private frame = new Float32Array(FRAME);
  private filled = 0;

  process([input]: Float32Array[][]): boolean {
    for (const sample of input?.[0] ?? []) {
      this.frame[this.filled++] = sample;
      if (this.filled < FRAME) continue;
      this.port.postMessage(this.frame, [this.frame.buffer]);
      this.frame = new Float32Array(FRAME);
      this.filled = 0;
    }
    return true;
  }
}

registerProcessor('frames', Frames);

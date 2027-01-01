/** The part of sherpa-onnx-node that is used here. The package ships no types of its own. */
declare module 'sherpa-onnx-node' {
  interface Sound {
    samples: Float32Array;
    sampleRate: number;
  }

  class OfflineTts {
    static createAsync(config: object): Promise<OfflineTts>;
    generateAsync(request: object): Promise<Sound>;
  }

  class OfflineRecognizer {
    static createAsync(config: object): Promise<OfflineRecognizer>;
    createStream(): { acceptWaveform(sound: Sound): void };
    decodeAsync(stream: object): Promise<{ text: string }>;
  }

  class Vad {
    constructor(config: object, bufferSeconds: number);
    acceptWaveform(samples: Float32Array): void;
    isDetected(): boolean;
    isEmpty(): boolean;
    pop(): void;
    reset(): void;
  }

  const sherpa: { OfflineTts: typeof OfflineTts; OfflineRecognizer: typeof OfflineRecognizer; Vad: typeof Vad };
  export default sherpa;
}

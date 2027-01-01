import path from 'node:path';
import sherpa from 'sherpa-onnx-node';
import type { FromVoice, ToVoice } from '@shared/voice';

type Line = Extract<ToVoice, { type: 'say' }>;

/** Speaks: turns sentences into sound one after the other, and falls silent at once when told to. */
export class Mouth {
  private queue: Line[] = [];
  private busy = false;
  /** Goes up on every hush, so a sentence that was being made is dropped. */
  private round = 0;

  private constructor(
    private tts: InstanceType<typeof sherpa.OfflineTts>,
    private tell: (message: FromVoice) => void,
  ) {}

  static async open(folder: string, tell: (message: FromVoice) => void): Promise<Mouth> {
    const at = (file: string) => path.join(folder, 'speaking', file);
    const tts = await sherpa.OfflineTts.createAsync({
      model: {
        supertonic: {
          durationPredictor: at('duration_predictor.int8.onnx'),
          textEncoder: at('text_encoder.int8.onnx'),
          vectorEstimator: at('vector_estimator.int8.onnx'),
          vocoder: at('vocoder.int8.onnx'),
          ttsJson: at('tts.json'),
          unicodeIndexer: at('unicode_indexer.bin'),
          voiceStyle: at('voice.bin'),
        },
        numThreads: 2,
        provider: 'cpu',
      },
      maxNumSentences: 1,
    });
    return new Mouth(tts, tell);
  }

  say(line: Line): void {
    this.queue.push(line);
    if (!this.busy) void this.work();
  }

  hush(): void {
    this.queue = [];
    this.round++;
  }

  private async work(): Promise<void> {
    this.busy = true;
    for (let line = this.queue.shift(); line; line = this.queue.shift()) {
      const round = this.round;
      const { text, voice: sid, speed, id } = line;
      const { samples, sampleRate } = await this.tts.generateAsync({
        text,
        sid,
        speed,
        enableExternalBuffer: false,
        generationConfig: { sid, speed, numSteps: 6, silenceScale: 0.2, extra: { lang: 'en' } },
      });
      if (round === this.round) this.tell({ type: 'speech', id, samples, rate: sampleRate });
    }
    this.busy = false;
  }
}

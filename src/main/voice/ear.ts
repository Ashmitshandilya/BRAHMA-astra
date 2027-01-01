import path from 'node:path';
import sherpa from 'sherpa-onnx-node';
import { FRAME, type FromVoice, HEARING_RATE } from '@shared/voice';

const SECOND = HEARING_RATE;
const LEAD_IN = Math.round(0.35 * SECOND);
const LONGEST = 45 * SECOND;
const CAPTION_EVERY = Math.round(0.7 * SECOND);
/** Silence that ends a turn, when the sentence sounds finished and when it doesn't. */
const PAUSE = Math.round(0.35 * SECOND);
const LONG_PAUSE = Math.round(1.1 * SECOND);

const UNFINISHED =
  /(^|\s)(and|but|or|so|because|the|a|an|to|of|in|on|at|for|with|from|like|if|that|which|is|are|my|your|our|um+|uh+|er+|hmm+)[\s.,…]*$|[,…]\s*$/i;

/** True when people would expect the speaker to go on. */
export function trailsOff(text: string): boolean {
  return UNFINISHED.test(text);
}

/** Cut-off speech can send the recognizer round in circles. Keeps the first round only. */
export function unwound(text: string): string {
  return text.replace(/(\b\S.{11,}?)(?:\s*\1)+.*$/su, '$1').trim();
}

/** Listens: notices speech, writes down what was said, and decides when the speaker is done. */
export class Ear {
  private heard: Float32Array[] = [];
  private length = 0;
  private speaking = false;
  /** Samples of quiet since the last speech, or undefined when nobody is in the middle of a turn. */
  private quiet?: number;
  private sinceCaption = 0;
  private captioning = false;
  private ending = false;
  /** Counts turns, so a transcript that comes in late isn't taken for the current one. */
  private turn = 0;

  private constructor(
    private vad: InstanceType<typeof sherpa.Vad>,
    private recognizer: InstanceType<typeof sherpa.OfflineRecognizer>,
    private tell: (message: FromVoice) => void,
  ) {}

  static async open(folder: string, tell: (message: FromVoice) => void): Promise<Ear> {
    const at = (file: string) => path.join(folder, 'hearing', file);
    const vad = new sherpa.Vad(
      {
        sileroVad: {
          model: path.join(folder, 'noticing', 'silero_vad.onnx'),
          threshold: 0.5,
          minSilenceDuration: 0.25,
          minSpeechDuration: 0.2,
          maxSpeechDuration: 40,
          windowSize: FRAME,
        },
        sampleRate: HEARING_RATE,
        numThreads: 1,
        provider: 'cpu',
      },
      60,
    );
    const recognizer = await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: HEARING_RATE, featureDim: 80 },
      modelConfig: {
        moonshine: { encoder: at('encoder_model.ort'), mergedDecoder: at('decoder_model_merged.ort') },
        tokens: at('tokens.txt'),
        numThreads: 2,
        provider: 'cpu',
      },
    });
    return new Ear(vad, recognizer, tell);
  }

  listen(frame: Float32Array): void {
    this.vad.acceptWaveform(frame);
    while (!this.vad.isEmpty()) this.vad.pop(); // The sound is kept here, together with what came just before it.
    this.keep(frame);

    const speaking = this.vad.isDetected();
    if (speaking && !this.speaking && this.quiet === undefined) this.tell({ type: 'hearing' });
    this.speaking = speaking;
    if (speaking) {
      this.quiet = 0;
      this.sinceCaption += frame.length;
      if (this.sinceCaption >= CAPTION_EVERY) void this.caption();
      if (this.length >= LONGEST) void this.finish(true);
      return;
    }
    if (this.quiet === undefined) return;
    const before = this.quiet;
    this.quiet += frame.length;
    if (before < PAUSE && this.quiet >= PAUSE) void this.finish(false);
    else if (this.quiet >= LONG_PAUSE) void this.finish(true);
  }

  /** Forgets a turn that was cut off, for example because the call ended. */
  reset(): void {
    this.turn++;
    this.heard = [];
    this.length = 0;
    this.quiet = undefined;
    this.sinceCaption = 0;
  }

  /** Between turns only the last moment is kept, so the first syllable isn't lost. */
  private keep(frame: Float32Array): void {
    this.heard.push(frame);
    this.length += frame.length;
    if (this.quiet !== undefined) return;
    while (this.length - this.heard[0]!.length >= LEAD_IN) this.length -= this.heard.shift()!.length;
  }

  private async transcribe(): Promise<string> {
    const samples = new Float32Array(this.length);
    let offset = 0;
    for (const part of this.heard) {
      samples.set(part, offset);
      offset += part.length;
    }
    const stream = this.recognizer.createStream();
    stream.acceptWaveform({ samples, sampleRate: HEARING_RATE });
    const { text } = await this.recognizer.decodeAsync(stream);
    return unwound(text.trim());
  }

  private async caption(): Promise<void> {
    if (this.captioning) return;
    this.sinceCaption = 0;
    this.captioning = true;
    const turn = this.turn;
    const text = await this.transcribe().finally(() => (this.captioning = false));
    if (turn === this.turn && text) this.tell({ type: 'caption', text });
  }

  /** Ends the turn, unless the sentence trails off and there is still time to go on. */
  private async finish(certain: boolean): Promise<void> {
    if (this.ending) return;
    this.ending = true;
    const turn = this.turn;
    const text = await this.transcribe().finally(() => (this.ending = false));
    if (turn !== this.turn) return;
    if (!certain && (this.speaking || trailsOff(text))) return;
    this.reset();
    this.tell({ type: 'heard', text });
  }
}

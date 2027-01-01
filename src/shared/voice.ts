/** What travels between the window and the voice engine during a call. */

/** The engine listens to short pieces of sound at this rate. */
export const HEARING_RATE = 16_000;
export const FRAME = 512;

export type ToVoice =
  | { type: 'sound'; samples: Float32Array }
  | { type: 'say'; id: number; text: string; voice: number; speed: number }
  /** Stop speaking and forget whatever was still to be said. */
  | { type: 'hush' };

export type FromVoice =
  | { type: 'ready' }
  | { type: 'broken'; detail: string }
  /** Someone started to speak. */
  | { type: 'hearing' }
  /** What was understood so far. */
  | { type: 'caption'; text: string }
  /** The speaker is done. Empty when it was only a noise. */
  | { type: 'heard'; text: string }
  | { type: 'speech'; id: number; samples: Float32Array; rate: number };

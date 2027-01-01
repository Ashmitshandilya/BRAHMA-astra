import type { FromVoice, ToVoice } from '@shared/voice';
import { brahma } from '../bridge';

/** The direct line between this window and the voice engine. */
export class Line {
  private constructor(
    private port: MessagePort,
    private stopListening: () => void,
  ) {}

  /** Opens the line and waits until the engine is ready. */
  static async open(listen: (message: FromVoice) => void): Promise<Line> {
    const { promise, resolve, reject } = Promise.withResolvers<Line>();
    const arrive = (event: MessageEvent) => {
      if (event.source !== window) return;
      if (event.data === 'voice-lost') {
        reject(new Error('The voice engine stopped.'));
        listen({ type: 'broken', detail: 'The voice engine stopped.' });
      }
      const [port] = event.ports;
      if (event.data !== 'voice-line' || !port) return;
      const line = new Line(port, () => window.removeEventListener('message', arrive));
      port.onmessage = ({ data }: MessageEvent<FromVoice>) => {
        if (data.type === 'ready') resolve(line);
        else if (data.type === 'broken') reject(new Error(data.detail));
        listen(data);
      };
    };
    window.addEventListener('message', arrive);
    try {
      await brahma.openVoice();
      return await promise;
    } catch (error) {
      window.removeEventListener('message', arrive);
      throw error;
    }
  }

  /** Sound is copied, never handed over: a message that carries its own memory arrives empty in another process. */
  send(message: ToVoice): void {
    this.port.postMessage(message);
  }

  close(): void {
    this.send({ type: 'hush' });
    this.stopListening();
    this.port.close();
    void brahma.closeVoice();
  }
}

import type { MessagePortMain } from 'electron';
import type { FromVoice, ToVoice } from '@shared/voice';
import { Ear } from './ear';
import { Mouth } from './mouth';

/*
 * Runs in a process of its own, so that a long sentence never makes the window stutter.
 * It gets one port per call, and everything it hears or says goes straight to the window.
 */

const folder = process.argv.at(-1)!;
let port: MessagePortMain | undefined;
const tell = (message: FromVoice) => port?.postMessage(message);

const opened = Promise.all([Ear.open(folder, tell), Mouth.open(folder, tell)]);
process.on('unhandledRejection', (error) => tell({ type: 'broken', detail: String(error) }));

process.parentPort.on('message', ({ ports: [line] }) => {
  port?.close();
  port = line;
  opened.then(
    ([ear, mouth]) => {
      mouth.hush();
      ear.reset();
      line!.on('message', ({ data }: { data: ToVoice }) => {
        if (data.type === 'sound') ear.listen(data.samples);
        else if (data.type === 'say') mouth.say(data);
        else mouth.hush();
      });
      line!.start();
      tell({ type: 'ready' });
    },
    (error: unknown) => tell({ type: 'broken', detail: String(error) }),
  );
});

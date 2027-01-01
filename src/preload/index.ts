import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Answer, Bridge } from '@shared/api';
import type { BrahmaEvent } from '@shared/types';

/** Calls that wait for their answer. */
const waiting = new Map<string, (answer: Answer) => void>();

const bridge: Bridge = {
  // Not with `invoke`: its answers overtake events that were sent before them, and then words come twice or not at all.
  call: (method, args) =>
    new Promise((resolve) => {
      const id = crypto.randomUUID();
      waiting.set(id, resolve);
      ipcRenderer.send('call', id, method, args);
    }),
  onEvent: (listener) => {
    ipcRenderer.on('event', (_, event: BrahmaEvent) => listener(event));
  },
  pathOf: (file) => webUtils.getPathForFile(file),
};

ipcRenderer.on('answer', (_, id: string, answer: Answer) => {
  waiting.get(id)?.(answer);
  waiting.delete(id);
});

contextBridge.exposeInMainWorld('brahma', bridge);

// A port can't cross the bridge as a value, so the voice line is passed on as a message to the page itself.
ipcRenderer.on('voice-line', ({ ports }) => window.postMessage('voice-line', '*', [...ports]));
ipcRenderer.on('voice-lost', () => window.postMessage('voice-lost', '*'));

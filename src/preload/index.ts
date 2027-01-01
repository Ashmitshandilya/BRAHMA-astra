import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Answer, Bridge } from '@shared/api';
import type { BrahmaEvent } from '@shared/types';

const bridge: Bridge = {
  call: (method, args) => ipcRenderer.invoke('call', method, args) as Promise<Answer>,
  onEvent: (listener) => {
    ipcRenderer.on('event', (_, event: BrahmaEvent) => listener(event));
  },
  pathOf: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('brahma', bridge);

// A port can't cross the bridge as a value, so the voice line is passed on as a message to the page itself.
ipcRenderer.on('voice-line', ({ ports }) => window.postMessage('voice-line', '*', [...ports]));
ipcRenderer.on('voice-lost', () => window.postMessage('voice-lost', '*'));

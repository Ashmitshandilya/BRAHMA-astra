import path from 'node:path';
import { createApi, type Desk } from '../../src/main/api';
import { Core } from '../../src/main/core';
import type { AgentDef, BrahmaEvent, Message, Mission } from '@shared/types';
import { place } from './place';

/** A vault like the one Windows provides, without the secrecy. */
export const vault = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (text: string) => Buffer.from([...text].reverse().join('')),
  decryptStringAsync: async (data: Buffer) => ({ result: [...data.toString()].reverse().join('') }),
};

const desk: Desk = {
  version: '0.0.0',
  voice: {
    status: () => ({ state: 'missing', progress: 0, megabytes: 1 }),
    install: () => undefined,
    remove: async () => undefined,
    open: async () => undefined,
    close: () => undefined,
  },
  pickFolder: async () => null,
  pickFiles: async () => [],
  pickSave: async () => null,
  save: async () => undefined,
  show: async () => undefined,
  openLink: () => undefined,
  copy: () => undefined,
};

// Tests must not find, or start, the programs that happen to be installed on this machine.
process.env.PATH = '';

/** An agent that is reached through a service of its own. */
export const served = (name: string, baseUrl: string): AgentDef => ({
  id: name.toLowerCase(),
  name,
  role: '',
  blurb: '',
  strengths: '',
  mark: '',
  hue: '#fff',
  options: [{ kind: 'openai', label: 'Service', note: '', billing: 'free', baseUrl }],
});

/** A whole Brahma in a temporary folder, without a window. */
export async function home(folder?: string) {
  const root = folder ?? (await place());
  const places = { data: root, work: path.join(root, 'work'), starters: path.resolve('resources/skills') };
  const core = new Core(places, vault, 'Raven');
  await core.begin();
  const api = createApi(core, desk);
  const events: BrahmaEvent[] = [];
  core.bus.on((event) => events.push(structuredClone(event)));

  /** Waits until something is true. */
  const until = async <T>(what: () => T | undefined | false, ms = 4000): Promise<T> => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 10))) {
      const found = what();
      if (found) return found;
    }
    throw new Error(`Waited too long for ${what}`);
  };

  return {
    root,
    core,
    api,
    events,
    until,
    messages: (threadId: string): Message[] => core.store.messages(threadId),
    /** The newest mission. */
    mission: (): Mission | undefined => core.missions.list()[0],
    close: () => core.end(),
  };
}

export type Home = Awaited<ReturnType<typeof home>>;

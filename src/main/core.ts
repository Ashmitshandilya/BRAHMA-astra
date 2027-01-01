import path from 'node:path';
import type { Settings } from '@shared/types';
import { Registry } from './agents/registry';
import { Approvals } from './approvals';
import { Bus } from './bus';
import { Given } from './given';
import { Head } from './head/head';
import { Keys, type Vault } from './keys';
import { Missions } from './missions';
import { Preferences } from './settings';
import { Skills } from './skills';
import { Store } from './store';
import { Talk } from './talk';
import { Threads } from './threads';

export interface Places {
  /** Brahma's own data. */
  data: string;
  /** Where finished work goes, unless the owner picks another folder. */
  work: string;
  /** The skills that come with Brahma. */
  starters: string;
}

/** Everything that works without a window, put together. */
export class Core {
  readonly bus = new Bus();
  readonly store: Store;
  readonly preferences: Preferences;
  readonly registry: Registry;
  readonly approvals: Approvals;
  readonly skills: Skills;
  readonly threads: Threads;
  readonly missions: Missions;
  readonly talk: Talk;
  readonly head: Head;
  readonly given: Given;
  private keys: Keys;

  constructor(
    private places: Places,
    vault: Vault,
    owner: string,
  ) {
    const at = (name: string) => path.join(places.data, name);
    const defaults: Settings = {
      ownerName: owner,
      introSeen: false,
      brainAgentId: '',
      brainModel: '',
      mode: 'ask',
      missionsFolder: places.work,
      trustedFolders: [],
      shortcut: 'Control+Alt+B',
      openAtLogin: false,
      keepInTray: true,
      voice: 0,
      voiceSpeed: 1.05,
      motion: 'full',
    };
    this.store = new Store(at('brahma.db'));
    this.keys = new Keys(at('keys.json'), vault);
    this.given = new Given(at('given'));
    this.preferences = new Preferences(this.store, this.bus, defaults);
    this.registry = new Registry(this.store, this.keys, this.bus);
    this.approvals = new Approvals(this.bus);
    this.skills = new Skills(at('skills'), at('plugin'), this.store, this.bus);
    this.threads = new Threads(this.store, this.bus);
    this.talk = new Talk(this.store, this.threads, this.registry, this.approvals, this.skills, this.preferences);
    this.missions = new Missions(this.store, this.bus, this.registry, this.threads, this.talk, this.skills, this.preferences);
    this.head = new Head(
      this.store,
      this.bus,
      this.registry,
      this.threads,
      this.missions,
      this.skills,
      this.preferences,
      at('quiet'),
    );
    this.bus.on((event) => {
      if (event.type === 'agent' || event.type === 'agent-removed' || event.type === 'settings') {
        this.bus.emit({ type: 'brain', brain: this.head.status() });
      }
    });
  }

  async begin(): Promise<void> {
    await Promise.all([this.keys.load(), this.skills.begin(this.places.starters)]);
    this.registry.checkAll();
  }

  /** Stops all work, gives the agents a moment to close, and puts the data away. */
  async end(): Promise<void> {
    for (const thread of this.threads.list()) this.head.stop(thread.id);
    await this.missions.stopAll();
    this.store.close();
  }
}

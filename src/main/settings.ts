import type { Settings } from '@shared/types';
import type { Bus } from './bus';
import type { Store } from './store';

/** The owner's choices. One live copy, saved on every change. */
export class Preferences {
  private now: Settings;

  constructor(
    private store: Store,
    private bus: Bus,
    defaults: Settings,
  ) {
    this.now = store.settings(defaults);
  }

  get(): Settings {
    return this.now;
  }

  change(change: Partial<Settings>): Settings {
    this.now = { ...this.now, ...change };
    this.store.saveSettings(this.now);
    this.bus.emit({ type: 'settings', settings: this.now });
    return this.now;
  }
}

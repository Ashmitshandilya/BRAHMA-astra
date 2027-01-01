import type { BrahmaEvent } from '@shared/types';

type Listener = (event: BrahmaEvent) => void;

/** Everything the window needs to hear about goes through here. */
export class Bus {
  private listeners = new Set<Listener>();

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: BrahmaEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

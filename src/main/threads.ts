import { randomUUID } from 'node:crypto';
import type { Activity, Message, Thread } from '@shared/types';
import type { Bus } from './bus';
import { Trouble } from './connect/connector';
import type { Store } from './store';

const UNNAMED = 'New conversation';

/** Conversations and the messages in them. There is one live copy of each thread, so nothing works on a stale one. */
export class Threads {
  private all: Map<string, Thread>;
  /** Messages being written right now. What is saved of them runs behind. */
  private live = new Map<string, Message>();

  constructor(
    private store: Store,
    private bus: Bus,
  ) {
    this.all = new Map(store.threads().map((thread) => [thread.id, thread]));
    // A message still marked as streaming was cut off when Brahma closed.
    for (const message of store.unfinished()) store.saveMessage(settled({ ...message, state: 'stopped' }));
  }

  list(): Thread[] {
    return [...this.all.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(id: string): Thread {
    const thread = this.all.get(id);
    if (!thread) throw new Trouble({ title: 'That conversation is gone', fix: 'It was deleted.' });
    return thread;
  }

  create(channel: string, init: Partial<Thread> = {}): Thread {
    const now = Date.now();
    const thread: Thread = { title: UNNAMED, ...init, id: randomUUID(), channel, createdAt: now, updatedAt: now };
    this.all.set(thread.id, thread);
    this.save(thread);
    return thread;
  }

  /** Does nothing for a deleted thread, so work that ends late can't bring it back. */
  save(thread: Thread): void {
    if (!this.all.has(thread.id)) return;
    this.store.saveThread(thread);
    this.bus.emit({ type: 'thread', thread });
  }

  /** Moves a thread to the top, and names it after the first thing said in it. */
  touch(thread: Thread, said?: string): void {
    thread.updatedAt = Date.now();
    if (said && thread.title === UNNAMED) thread.title = shorten(said);
    this.save(thread);
  }

  remove(id: string): void {
    this.all.delete(id);
    this.store.deleteThread(id);
    this.bus.emit({ type: 'thread-removed', id });
  }

  messages(threadId: string): Message[] {
    return this.store.messages(threadId).map((message) => this.live.get(message.id) ?? message);
  }

  put(message: Message, announce = true): void {
    if (message.state === 'streaming') this.live.set(message.id, message);
    else this.live.delete(message.id);
    if (!this.all.has(message.threadId)) return;
    this.store.saveMessage(message);
    if (announce) this.bus.emit({ type: 'message', message: { ...message } });
  }

  add(message: Omit<Message, 'id' | 'at' | 'state'>): Message {
    const full: Message = { ...message, id: randomUUID(), at: Date.now(), state: 'done' };
    this.put(full);
    return full;
  }

  write(message: Omit<Message, 'id' | 'at' | 'state' | 'text'>): LiveMessage {
    return new LiveMessage(this, this.bus, { ...message, text: '', id: randomUUID(), at: Date.now(), state: 'streaming' });
  }

  drop(message: Message): void {
    this.store.deleteMessage(message.id);
    this.bus.emit({ type: 'message-removed', threadId: message.threadId, id: message.id });
  }
}

/** A message that is being written right now. */
export class LiveMessage {
  constructor(
    private threads: Threads,
    private bus: Bus,
    readonly message: Message,
  ) {
    threads.put(message);
  }

  say(text: string): void {
    const { threadId, id } = this.message;
    this.message.text += text;
    this.bus.emit({ type: 'delta', threadId, messageId: id, text });
  }

  show(activity: Omit<Activity, 'at'>): void {
    const list = (this.message.activity ??= []);
    const index = list.findIndex((entry) => entry.id === activity.id);
    const entry: Activity = { ...list[index], ...activity, at: list[index]?.at ?? Date.now() };
    if (index < 0) list.push(entry);
    else list[index] = entry;
    this.threads.put(this.message, false);
    this.bus.emit({ type: 'activity', threadId: this.message.threadId, messageId: this.message.id, activity: entry });
  }

  finish(change: Partial<Message> = {}): Message {
    Object.assign(this.message, { state: 'done' }, change);
    Object.assign(this.message, settled(this.message), { text: this.message.text.trim() });
    this.threads.put(this.message);
    return this.message;
  }
}

/** Nothing can still be running in a message that has ended. */
function settled(message: Message): Message {
  const end = message.state === 'done' ? 'done' : 'failed';
  const activity = message.activity?.map((entry) => (entry.state === 'running' ? { ...entry, state: end } : entry));
  return { ...message, activity } as Message;
}

export function shorten(text: string, max = 52): string {
  const line = text.replace(/\s+/g, ' ').replace(/(?<!\S)@(?=\p{L})/gu, '').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 16)).replace(/[\s,;:.]+$/, '')}…`;
}

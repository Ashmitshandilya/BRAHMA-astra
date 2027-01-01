import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  AgentDef,
  AgentSetup,
  MemoryNote,
  Message,
  Mission,
  Settings,
  Thread,
} from '@shared/types';

/** Where an agent's own conversation lives, so it can be picked up again. */
export interface AgentSession {
  key: string;
  id: string;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS values_ (key TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS plugins (id TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS setups (id TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY, updated INTEGER NOT NULL, body TEXT NOT NULL, session TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    at INTEGER NOT NULL, body TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS messages_by_thread ON messages(thread, at);
  CREATE TABLE IF NOT EXISTS missions (
    id TEXT PRIMARY KEY,
    thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    created INTEGER NOT NULL, body TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS memory (id TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL) STRICT;
`;

/** All of Brahma's data, in one SQLite file on this PC. */
export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  private all<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.db
      .prepare(sql)
      .all(...args)
      .map((row) => JSON.parse(String(row.body)) as T);
  }

  private one<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.all<T>(sql, ...args)[0];
  }

  private run(sql: string, ...args: SQLInputValue[]): void {
    this.db.prepare(sql).run(...args);
  }

  settings(defaults: Settings): Settings {
    return { ...defaults, ...this.one<Partial<Settings>>("SELECT body FROM values_ WHERE key = 'settings'") };
  }

  saveSettings(settings: Settings): void {
    this.run("INSERT OR REPLACE INTO values_ VALUES ('settings', ?)", JSON.stringify(settings));
  }

  /** Names of found skills the owner allowed, or Brahma skills they turned off. */
  skillChoices(): Record<string, boolean> {
    return this.one<Record<string, boolean>>("SELECT body FROM values_ WHERE key = 'skills'") ?? {};
  }

  saveSkillChoices(choices: Record<string, boolean>): void {
    this.run("INSERT OR REPLACE INTO values_ VALUES ('skills', ?)", JSON.stringify(choices));
  }

  plugins(): AgentDef[] {
    return this.all('SELECT body FROM plugins ORDER BY rowid');
  }

  savePlugin(def: AgentDef): void {
    this.run('INSERT OR REPLACE INTO plugins VALUES (?, ?)', def.id, JSON.stringify(def));
  }

  deletePlugin(id: string): void {
    this.run('DELETE FROM plugins WHERE id = ?', id);
    this.run('DELETE FROM setups WHERE id = ?', id);
  }

  setup(id: string): AgentSetup | undefined {
    return this.one('SELECT body FROM setups WHERE id = ?', id);
  }

  saveSetup(id: string, setup: AgentSetup): void {
    this.run('INSERT OR REPLACE INTO setups VALUES (?, ?)', id, JSON.stringify(setup));
  }

  threads(): Thread[] {
    return this.all('SELECT body FROM threads ORDER BY updated DESC');
  }

  saveThread(thread: Thread): void {
    this.run(
      `INSERT INTO threads (id, updated, body) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET updated = excluded.updated, body = excluded.body`,
      thread.id,
      thread.updatedAt,
      JSON.stringify(thread),
    );
  }

  deleteThread(id: string): void {
    this.run('DELETE FROM threads WHERE id = ?', id);
  }

  session(threadId: string): AgentSession | undefined {
    const row = this.db.prepare('SELECT session FROM threads WHERE id = ?').get(threadId);
    return row?.session ? (JSON.parse(String(row.session)) as AgentSession) : undefined;
  }

  saveSession(threadId: string, session: AgentSession): void {
    this.run('UPDATE threads SET session = ? WHERE id = ?', JSON.stringify(session), threadId);
  }

  messages(threadId: string): Message[] {
    return this.all('SELECT body FROM messages WHERE thread = ? ORDER BY at, rowid', threadId);
  }

  unfinished(): Message[] {
    return this.all("SELECT body FROM messages WHERE json_extract(body, '$.state') = 'streaming'");
  }

  message(id: string): Message | undefined {
    return this.one('SELECT body FROM messages WHERE id = ?', id);
  }

  saveMessage(message: Message): void {
    this.run(
      `INSERT INTO messages VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body`,
      message.id,
      message.threadId,
      message.at,
      JSON.stringify(message),
    );
  }

  deleteMessage(id: string): void {
    this.run('DELETE FROM messages WHERE id = ?', id);
  }

  missions(): Mission[] {
    return this.all('SELECT body FROM missions ORDER BY created DESC');
  }

  saveMission(mission: Mission): void {
    this.run(
      `INSERT INTO missions VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body`,
      mission.id,
      mission.threadId,
      mission.createdAt,
      JSON.stringify(mission),
    );
  }

  memory(): MemoryNote[] {
    return this.all('SELECT body FROM memory ORDER BY at');
  }

  saveNote(note: MemoryNote): void {
    this.run('INSERT OR REPLACE INTO memory VALUES (?, ?, ?)', note.id, note.at, JSON.stringify(note));
  }

  deleteNote(id: string): void {
    this.run('DELETE FROM memory WHERE id = ?', id);
  }

  /** Conversations, missions and memory. Agent connections and settings stay. */
  erase(): void {
    this.db.exec('DELETE FROM missions; DELETE FROM messages; DELETE FROM threads; DELETE FROM memory; VACUUM;');
  }
}

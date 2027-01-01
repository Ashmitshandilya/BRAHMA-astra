import { setTimeout as wait } from 'node:timers/promises';
import type { Agent, AgentDef, AgentSetup, Connection, ConnectionKind, Health, ModelInfo } from '@shared/types';
import type { Bus } from '../bus';
import { connectorFor } from '../connect';
import { type Link, Trouble, toProblem } from '../connect/connector';
import type { Keys } from '../keys';
import type { Store } from '../store';
import { AGENTS, CLAUDE_TEAM, PLUGINS, STARTS_ON_BENCH } from './catalog';

const OFF: Health = { state: 'off', detail: 'Not connected yet.' };

/** How long the first answer waits for connections that are still being looked at. A server may be switched off. */
const PATIENCE_MS = 5000;

/** Programs that carry their own sign-in, so they can be found without asking anything. */
const FINDABLE = new Set<ConnectionKind>(['claude-code', 'codex', 'muse-code', 'acp']);

/** Every agent Brahma knows: who they are, how they connect, and whether they are ready. */
export class Registry {
  /** Resolves once every connection has been looked at after the start, or has had its time. */
  settled: Promise<void> = Promise.resolve();

  private health = new Map<string, Health>();
  private found = new Map<string, ConnectionKind>();

  constructor(
    private store: Store,
    private keys: Keys,
    private bus: Bus,
  ) {}

  /** What the catalog says about an agent may have changed since it was added, and then the catalog is right. */
  private defs(): AgentDef[] {
    const added = this.store.plugins().map((saved) => {
      // An agent of the owner's own can have the same name.
      const listed = PLUGINS.find(({ id, options }) => id === saved.id && options[0]!.label === saved.options[0]!.label);
      return listed ?? saved;
    });
    return [...AGENTS, ...added];
  }

  private setup(id: string): AgentSetup {
    return (
      this.store.setup(id) ?? {
        access: 'ask',
        onBench: STARTS_ON_BENCH.has(id),
        ...(id === 'claude' && { team: CLAUDE_TEAM }),
      }
    );
  }

  private view(def: AgentDef): Agent {
    const setup = this.setup(def.id);
    return {
      ...def,
      ...setup,
      health: setup.connection ? (this.health.get(def.id) ?? { state: 'checking', detail: 'Checking…' }) : OFF,
      keyEnd: this.keys.end(def.id),
      found: this.found.get(def.id),
    };
  }

  list(): Agent[] {
    return this.defs().map((def) => this.view(def));
  }

  get(id: string): Agent {
    const def = this.defs().find((candidate) => candidate.id === id);
    if (!def) throw new Trouble({ title: 'That agent isn’t here any more', fix: 'Choose another one.' });
    return this.view(def);
  }

  has(id: string): boolean {
    return this.defs().some((def) => def.id === id);
  }

  /** Agents that can be given a step right now. */
  available(): Agent[] {
    return this.list().filter((agent) => !agent.onBench && agent.health.state === 'ready');
  }

  link(agent: Agent, connection = agent.connection, key = this.keys.get(agent.id)): Link {
    if (!connection) {
      throw new Trouble({ title: `${agent.name} isn’t connected yet`, fix: 'Connect it from its channel.', action: 'connect' });
    }
    const option = agent.options.find((candidate) => candidate.kind === connection.kind) ?? agent.options[0]!;
    return { name: agent.name, connection, option, key: option.keyUrl === undefined ? undefined : key };
  }

  private changed(id: string): Agent {
    const agent = this.get(id);
    this.bus.emit({ type: 'agent', agent });
    return agent;
  }

  private save(id: string, change: Partial<AgentSetup>): void {
    this.store.saveSetup(id, { ...this.setup(id), ...change });
  }

  /** Connects an agent. One that isn't here yet moves in from the catalog. */
  async connect(id: string, connection: Connection, typed?: string): Promise<Agent> {
    const newcomer = this.has(id) ? undefined : PLUGINS.find((def) => def.id === id);
    const agent = newcomer ? this.view(newcomer) : this.get(id);
    const key = typed?.replace(/\s/g, '');
    if (key) {
      if (/[^!-~]/.test(key)) {
        throw new Trouble({ title: 'That isn’t a whole key', fix: 'Copy it again on the provider’s page, with every character showing.' });
      }
      // A key that is refused isn't kept, and whatever worked before goes on working.
      const { state, detail } = await this.look(this.link(agent, connection, key));
      if (state === 'needs-key') throw new Trouble({ title: `${agent.name} isn’t connected`, fix: detail });
      await this.keys.set(id, key);
    }
    if (newcomer) this.add(newcomer);
    this.save(id, { connection });
    return this.check(id);
  }

  /** Deletes a key, and with it the connection that can't do without one. */
  async forgetKey(id: string): Promise<Agent> {
    const agent = this.get(id);
    await this.keys.delete(id);
    return agent.connection && this.link(agent).option.keyUrl ? this.disconnect(id) : this.check(id);
  }

  disconnect(id: string): Agent {
    this.save(id, { connection: undefined });
    this.health.delete(id);
    void this.lookFor(this.get(id));
    return this.changed(id);
  }

  change(id: string, change: Partial<Omit<AgentSetup, 'connection'>>): Agent {
    this.save(id, change);
    return this.changed(id);
  }

  async check(id: string): Promise<Agent> {
    const agent = this.get(id);
    if (!agent.connection) return this.changed(id);
    const checking: Health = { state: 'checking', detail: 'Checking…' };
    this.health.set(id, checking);
    this.changed(id);
    const health = await this.look(this.link(agent));
    // Only the newest look counts. A slow one may still be on its way when a key or an address has changed.
    if (this.health.get(id) === checking) this.health.set(id, health);
    return this.changed(id);
  }

  private async look(link: Link): Promise<Health> {
    const connector = connectorFor(link.connection.kind);
    if (!connector) return { state: 'ready', detail: 'Ready for hand-offs.', billing: link.option.billing };
    return connector.check(link).catch((error: unknown) => {
      const problem = toProblem(error, link.name);
      return { state: 'unreachable' as const, detail: `${problem.title}. ${problem.fix}` };
    });
  }

  /** Looks at every connection, and for agents already installed and signed in on this PC. */
  checkAll(): void {
    const connected = this.list().filter((agent) => agent.connection);
    const looks = Promise.allSettled(connected.map((agent) => this.check(agent.id)));
    this.settled = Promise.race([looks, wait(PATIENCE_MS, undefined, { ref: false })]).then(() => undefined);
    for (const agent of this.list()) if (!agent.connection) void this.lookFor(agent);
  }

  private async lookFor(agent: Agent): Promise<void> {
    for (const option of agent.options) {
      if (!FINDABLE.has(option.kind)) continue;
      const health = await connectorFor(option.kind)!.check(this.link(agent, { kind: option.kind }));
      if (health.state !== 'ready') continue;
      this.found.set(agent.id, option.kind);
      if (this.has(agent.id)) this.changed(agent.id);
      return;
    }
  }

  async models(id: string): Promise<ModelInfo[]> {
    const link = this.link(this.get(id));
    return connectorFor(link.connection.kind)?.models(link) ?? [];
  }

  add(def: AgentDef): Agent {
    if (this.has(def.id)) throw new Trouble({ title: `${def.name} is already here`, fix: 'Open its channel from the list.' });
    this.store.savePlugin({ ...def, plugin: true });
    return this.changed(def.id);
  }

  async remove(id: string): Promise<void> {
    if (!this.get(id).plugin) throw new Trouble({ title: 'This agent came with Brahma', fix: 'Put it on the bench instead.' });
    await this.keys.delete(id);
    this.store.deletePlugin(id);
    this.health.delete(id);
    this.bus.emit({ type: 'agent-removed', id });
  }
}

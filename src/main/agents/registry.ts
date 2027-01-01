import type { Agent, AgentDef, AgentSetup, Connection, ConnectionKind, Health, ModelInfo } from '@shared/types';
import type { Bus } from '../bus';
import { connectorFor } from '../connect';
import { type Link, Trouble, toProblem } from '../connect/connector';
import type { Keys } from '../keys';
import type { Store } from '../store';
import { AGENTS, CLAUDE_TEAM, STARTS_ON_BENCH } from './catalog';

const OFF: Health = { state: 'off', detail: 'Not connected yet.' };

/** Programs that carry their own sign-in, so they can be found without asking anything. */
const FINDABLE = new Set<ConnectionKind>(['claude-code', 'codex', 'muse-code', 'acp']);

/** Every agent Brahma knows: who they are, how they connect, and whether they are ready. */
export class Registry {
  /** Resolves once every connection has been looked at after the start. */
  settled: Promise<void> = Promise.resolve();

  private health = new Map<string, Health>();
  private found = new Map<string, ConnectionKind>();

  constructor(
    private store: Store,
    private keys: Keys,
    private bus: Bus,
  ) {}

  private defs(): AgentDef[] {
    return [...AGENTS, ...this.store.plugins()];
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
      hasKey: this.keys.has(def.id),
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
    return { name: agent.name, connection, option, key };
  }

  private changed(id: string): Agent {
    const agent = this.get(id);
    this.bus.emit({ type: 'agent', agent });
    return agent;
  }

  private save(id: string, change: Partial<AgentSetup>): void {
    this.store.saveSetup(id, { ...this.setup(id), ...change });
  }

  async connect(id: string, connection: Connection, key?: string): Promise<Agent> {
    if (key) await this.keys.set(id, key.trim());
    this.save(id, { connection });
    return this.check(id);
  }

  async disconnect(id: string): Promise<Agent> {
    await this.keys.delete(id);
    this.save(id, { connection: undefined });
    this.health.delete(id);
    return this.changed(id);
  }

  change(id: string, change: Partial<Omit<AgentSetup, 'connection'>>): Agent {
    this.save(id, change);
    return this.changed(id);
  }

  async check(id: string): Promise<Agent> {
    const agent = this.get(id);
    if (!agent.connection) return agent;
    this.health.set(id, { state: 'checking', detail: 'Checking…' });
    this.changed(id);
    const link = this.link(agent);
    const connector = connectorFor(agent.connection.kind);
    const health: Health = connector
      ? await connector.check(link).catch((error: unknown) => {
          const problem = toProblem(error, agent.name);
          return { state: 'unreachable' as const, detail: `${problem.title}. ${problem.fix}` };
        })
      : { state: 'ready', detail: 'Ready for hand-offs.', billing: link.option.billing };
    this.health.set(id, health);
    return this.changed(id);
  }

  /** Looks at every connection, and for agents already installed and signed in on this PC. */
  checkAll(): void {
    const connected = this.list().filter((agent) => agent.connection);
    this.settled = Promise.all(connected.map((agent) => this.check(agent.id))).then(() => undefined);
    void this.find();
  }

  async find(): Promise<void> {
    await Promise.all(this.list().map((agent) => (agent.connection ? undefined : this.lookFor(agent))));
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

  models(id: string, connection?: Connection, key?: string): Promise<ModelInfo[]> {
    const agent = this.get(id);
    const link = this.link(agent, connection ?? agent.connection, key?.trim() || this.keys.get(id));
    return connectorFor(link.connection.kind)?.models(link) ?? Promise.resolve([]);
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

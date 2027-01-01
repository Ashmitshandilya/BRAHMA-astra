import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { Agent, BrainStatus, Message, Mission, Thread } from '@shared/types';
import type { Registry } from '../agents/registry';
import type { Bus } from '../bus';
import { connectorFor } from '../connect';
import { toProblem, type Turn } from '../connect/connector';
import { withFiles } from '../given';
import type { Missions } from '../missions';
import type { Preferences } from '../settings';
import type { Skills } from '../skills';
import type { Store } from '../store';
import type { LiveMessage, Threads } from '../threads';
import { type Act, BlockReader, type Blocks } from './blocks';
import { demoAnswer, demoDigest, typeOut } from './demo';
import { digestPrompt, headPrompt, learnPrompt, reportOf, workNote } from './prompts';

/** Order in which Brahma looks for a brain when its owner hasn't chosen one. */
const BRAIN_ORDER = ['claude', 'claude-code', 'chatgpt', 'muse'];

const YES =
  /^(yes|yep|yeah|sure|ok(ay)?|go( ahead| for it)?|do it|start|begin|proceed|please do|sounds good|let.?s go|haan|theek hai)([\s,.!]+(please|now|brahma|go ahead|do it|start( it)?|begin))*[\s.!]*$/i;

/** Local models hold far less text than hosted ones, so they get a shorter memory of the conversation. */
const ROOM = {
  small: { history: 10_000, report: 3000, recall: 1200 },
  large: { history: 80_000, report: 16_000, recall: 6000 },
};

interface Thinking {
  done: Promise<void>;
  stop: AbortController;
  /** Reading reports isn't cut off by the owner's next message. It comes first, then the answer. */
  reading: boolean;
}

/** Brahma's Head: reads what its owner says, plans, and reads the reports when they come in. */
export class Head {
  /** True during a call. Everything said then is read aloud, so it is written to be heard. */
  onCall = false;

  private thinking = new Map<string, Thinking>();

  constructor(
    private store: Store,
    private bus: Bus,
    private registry: Registry,
    private threads: Threads,
    private missions: Missions,
    private skills: Skills,
    private preferences: Preferences,
    private quietFolder: string,
  ) {
    missions.onReports = (mission) => this.digest(mission);
  }

  /**
   * The agent whose connection does the thinking: the one its owner chose, or else the best that is ready.
   * A connection that is down is still tried, so the owner hears what is wrong instead of getting a demo.
   */
  private brain(): Agent | undefined {
    const connected = this.registry.list().filter((agent) => agent.connection && agent.connection.kind !== 'handoff');
    const { brainAgentId } = this.preferences.get();
    const rank = (agent: Agent) => {
      const place = BRAIN_ORDER.includes(agent.id) ? BRAIN_ORDER.indexOf(agent.id) : BRAIN_ORDER.length;
      return place + (agent.health.state === 'ready' ? 0 : 100);
    };
    return connected.find((agent) => agent.id === brainAgentId) ?? connected.sort((a, b) => rank(a) - rank(b))[0];
  }

  status(): BrainStatus {
    const agent = this.brain();
    if (!agent) return { agentId: '', label: 'Demo', ready: true, demo: true };
    const option = agent.options.find((candidate) => candidate.kind === agent.connection!.kind);
    const model = this.preferences.get().brainModel || agent.connection!.model;
    return { agentId: agent.id, label: option?.label ?? agent.name, model, ready: agent.health.state === 'ready', demo: false };
  }

  /** Takes a message from the owner. It interrupts an answer that is still being given. */
  async receive(thread: Thread, message: Message): Promise<void> {
    const now = this.thinking.get(thread.id);
    if (!now?.reading) now?.stop.abort(new Error('Interrupted'));
    await this.inTurn(thread.id, false, (signal) => this.answer(thread, message, signal));
  }

  stop(threadId: string): void {
    this.thinking.get(threadId)?.stop.abort(new Error('Stopped'));
  }

  /** One thought at a time per thread, in the order they came. */
  private inTurn(threadId: string, reading: boolean, act: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const before = this.thinking.get(threadId)?.done ?? Promise.resolve();
    const stop = new AbortController();
    const done = before.then(() => act(stop.signal));
    const now: Thinking = { done, stop, reading };
    this.thinking.set(threadId, now);
    return done.finally(() => {
      if (this.thinking.get(threadId) === now) this.thinking.delete(threadId);
    });
  }

  private write(threadId: string, extra: Partial<Message> = {}): LiveMessage {
    return this.threads.write({ threadId, author: 'brahma', ...(this.onCall && { spoken: true }), ...extra });
  }

  /* ---------- Answering ---------- */

  private async answer(thread: Thread, message: Message, signal: AbortSignal): Promise<void> {
    const live = this.write(thread.id);
    try {
      const waiting = this.missions.proposedIn(thread.id);
      if (waiting && YES.test(message.text.trim())) {
        live.say('Starting now.');
        live.finish();
        this.missions.start(waiting.id);
        return;
      }
      await this.registry.settled;
      const blocks = this.brain() ? await this.consider(thread, message, live, signal) : await this.pretend(message, live, signal);
      await this.act(blocks, thread, message, live);
    } catch (error) {
      this.fail(live, error, signal);
    }
  }

  private pretend(message: Message, live: LiveMessage, signal: AbortSignal): Promise<Blocks> {
    live.message.demo = true;
    const waits = this.preferences.get().mode === 'ask';
    return this.playOut(demoAnswer(message.text, this.registry.list(), waits), live, signal);
  }

  /** Thinks about a message, opening skills on the way and repairing an unreadable plan once. */
  private async consider(thread: Thread, message: Message, live: LiveMessage, signal: AbortSignal): Promise<Blocks> {
    const system = this.systemPrompt();
    const turns = await this.history(thread);
    turns.push({ role: 'user', text: `${await withFiles(message, false)}\n\n${this.notes(thread)}` });
    let blocks = await this.think(system, turns, live, signal);
    for (let hop = 0; hop < 2 && blocks.open; hop++) {
      const text = await this.skills.read(blocks.open).catch(() => 'There is no skill with that name.');
      live.show({ id: randomUUID(), kind: 'skill', label: `Reading the skill ${blocks.open}`, state: 'done' });
      turns.push({ role: 'assistant', text: `I’d like to read the skill ${blocks.open}.` });
      turns.push({ role: 'user', text: `The skill ${blocks.open}:\n\n${text}\n\nNow answer my last message.` });
      blocks = await this.think(system, turns, live, signal);
    }
    if (blocks.broken) {
      const fix = `Your plan block could not be read as JSON. Write only the corrected block, nothing else.\n\n${blocks.broken}`;
      turns.push({ role: 'assistant', text: live.message.text || 'Here is the plan.' }, { role: 'user', text: fix });
      const repaired = await this.think(system, turns, undefined, signal);
      blocks = { ...blocks, plan: repaired.plan };
    }
    return blocks;
  }

  /** Does what the brain decided: notes, a plan, or a change to running work. */
  private async act(blocks: Blocks, thread: Thread, message: Message, live: LiveMessage): Promise<void> {
    const known = new Set(this.store.memory().map((note) => note.text));
    const remembered = blocks.remember.filter((text) => !known.has(text));
    for (const text of remembered) this.store.saveNote({ id: randomUUID(), text, at: Date.now() });
    if (remembered.length) this.bus.emit({ type: 'memory', memory: this.store.memory() });

    const mission = blocks.plan && this.propose(thread, message, blocks);
    if (mission && !live.message.text.trim()) live.say('Here is how I would do it.');
    live.finish({ missionId: mission?.id, moves: blocks.moves, remembered });
    if (mission && this.missions.list().filter((other) => other.threadId === thread.id).length === 1) thread.title = mission.title;
    this.threads.touch(thread);
    if (mission && this.preferences.get().mode === 'go') this.missions.start(mission.id);
    if (blocks.act) this.steer(thread, blocks.act);
  }

  private propose(thread: Thread, message: Message, { plan }: Blocks): Mission | undefined {
    const demo = !this.brain();
    const cast = demo ? this.registry.list().filter((agent) => !agent.onBench) : this.registry.available();
    if (cast.length === 0) return undefined;
    const files = this.store.messages(thread.id).flatMap((said) => said.attachments ?? []);
    return this.missions.propose({ thread, request: message.text, plan: plan!, files, cast, demo });
  }

  private steer(thread: Thread, { do: verb, step }: Act): void {
    const mission = this.missions.relevantTo(thread.id).find((candidate) => candidate.status !== 'done');
    if (!mission) return;
    if (verb === 'start' && mission.status === 'proposed') this.missions.start(mission.id);
    else if (verb === 'start' && mission.status !== 'working') this.missions.resume(mission.id);
    else if (verb === 'stop') this.missions.stop(mission.id);
    else if (verb === 'retry' && step) this.missions.retry(mission.id, step);
    else if (verb === 'skip' && step) this.missions.skip(mission.id, step);
  }

  /* ---------- Reading reports ---------- */

  /** Reads every report and tells the owner what came back and what to do next. */
  private digest(mission: Mission): Promise<void> {
    return this.inTurn(mission.threadId, true, async (signal) => {
      const live = this.write(mission.threadId, { missionId: mission.id, digest: true });
      try {
        let blocks: Blocks;
        if (mission.demo) {
          live.message.demo = true;
          blocks = await this.playOut(demoDigest(mission, this.missions.nameOf), live, signal);
        } else {
          const prompt = digestPrompt(this.preferences.get().ownerName, mission, this.reports(mission, this.room().report), this.onCall);
          blocks = await this.think(this.systemPrompt(), [{ role: 'user', text: prompt }], live, signal);
        }
        live.finish({ moves: blocks.moves });
      } catch (error) {
        this.fail(live, error, signal);
      }
    });
  }

  /** Runs a failed or stopped answer again. */
  async retry(message: Message): Promise<void> {
    this.threads.drop(message);
    const mission = this.missions.find(message.missionId);
    if (message.digest && mission) return this.digest(mission);
    if (message.skillDraft !== undefined && mission) return this.learn(mission);
    const question = this.store.messages(message.threadId).findLast((candidate) => candidate.author === 'owner');
    if (question) await this.receive(this.threads.get(message.threadId), question);
  }

  /** Writes a skill from a finished mission. It is only saved after its owner has read it. */
  learn(mission: Mission): Promise<void> {
    return this.inTurn(mission.threadId, false, async (signal) => {
      const live = this.write(mission.threadId, { missionId: mission.id, skillDraft: '' });
      try {
        if (!this.brain()) {
          live.say('I can write a skill once a real AI is connected.');
          live.finish();
          return;
        }
        const prompt = learnPrompt(this.preferences.get().ownerName, mission, this.reports(mission, this.room().report));
        let draft = '';
        await this.ask('You write clear, reusable instructions for AI agents.', [{ role: 'user', text: prompt }], signal, (text) => (draft += text));
        live.say('Here is what I’d keep from this. Read it through, change what you like, and save it if it’s right.');
        live.finish({ skillDraft: draft.replace(/^```\w*\n|\n```\s*$/g, '').trim() });
      } catch (error) {
        this.fail(live, error, signal);
      }
    });
  }

  private fail(live: LiveMessage, error: unknown, signal: AbortSignal): void {
    if (signal.aborted) live.finish({ state: 'stopped' });
    else live.finish({ state: 'failed', problem: toProblem(error, 'Brahma’s brain') });
  }

  /* ---------- Thinking ---------- */

  private async playOut(text: string, live: LiveMessage, signal: AbortSignal): Promise<Blocks> {
    const reader = new BlockReader((said) => live.say(said));
    await typeOut(text, signal, (said) => reader.push(said));
    return reader.end();
  }

  private async think(system: string, turns: Turn[], live: LiveMessage | undefined, signal: AbortSignal): Promise<Blocks> {
    const reader = new BlockReader((text) => live?.say(text));
    await this.ask(system, turns, signal, (text) => reader.push(text), live);
    return reader.end();
  }

  private async ask(system: string, turns: Turn[], signal: AbortSignal, onText: (text: string) => void, live?: LiveMessage): Promise<void> {
    const agent = this.brain()!;
    const connection = { ...agent.connection!, model: this.preferences.get().brainModel || agent.connection!.model };
    await mkdir(this.quietFolder, { recursive: true });
    const { usage } = await connectorFor(connection.kind)!.run(this.registry.link(agent, connection), {
      system,
      turns,
      folder: this.quietFolder,
      reads: [],
      access: 'read',
      team: [],
      inProject: false,
      thinkOnly: true,
      signal,
      on: (event) => {
        if (event.type === 'text') onText(event.text);
        else if (event.type === 'model' && live) live.message.model = event.model;
      },
      ask: async () => ({}), // Thinking never needs permission for anything.
    });
    if (live) live.message.usage = usage;
  }

  private systemPrompt(): string {
    const available = this.registry.available();
    return headPrompt({
      owner: this.preferences.get().ownerName,
      available,
      resting: this.registry.list().filter((agent) => !available.some((other) => other.id === agent.id)),
      skills: this.skills.enabled(),
      memory: this.store.memory(),
      mode: this.preferences.get().mode,
      spoken: this.onCall,
    });
  }

  private room(): (typeof ROOM)['large'] {
    return this.brain()?.connection?.kind === 'ollama' ? ROOM.small : ROOM.large;
  }

  private reports(mission: Mission, limit: number): string {
    return mission.steps.map((step) => reportOf(step, this.missions.nameOf(step.agentId), limit)).join('\n\n');
  }

  /** What was said before the owner's last message. The newest is kept when there isn't room for all. */
  private async history(thread: Thread): Promise<Turn[]> {
    const said = this.store.messages(thread.id).filter((message) => message.text && message.state !== 'failed' && !message.demo);
    const before = said.slice(0, Math.max(said.findLastIndex((message) => message.author === 'owner'), 0));
    let room = this.room().history;
    const turns: Turn[] = [];
    for (const message of before.reverse()) {
      const text = `${await withFiles(message, false)}${this.planIn(message)}`;
      room -= text.length;
      if (room < 0) break;
      const role = message.author === 'owner' ? 'user' : 'assistant';
      const next = turns[0];
      if (next?.role === role) next.text = `${text}\n\n${next.text}`;
      else turns.unshift({ role, text });
    }
    if (turns[0]?.role === 'assistant') turns.shift();
    return turns;
  }

  private planIn(message: Message): string {
    const mission = message.digest ? undefined : this.missions.find(message.missionId);
    if (!mission) return '';
    const steps = mission.steps.map((step) => `${step.id}. ${this.missions.nameOf(step.agentId)}, ${step.title}`);
    return `\n\n[Plan “${mission.title}”: ${steps.join('; ')}]`;
  }

  /** What is going on, sent along with the owner's words: the time, the work, and the last reports in full. */
  private notes(thread: Thread): string {
    const now = new Date().toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' });
    const work = this.missions.relevantTo(thread.id);
    const parts = [`It is ${now}.`];
    if (work.length) {
      parts.push(`Work on the desk:\n${work.map((mission) => workNote(mission, this.missions.nameOf, this.missions.doing)).join('\n\n')}`);
    }
    const last = work.find((mission) => mission.threadId === thread.id);
    if (last?.steps.some((step) => step.report)) {
      parts.push(`Reports on “${last.title}”, in case ${this.preferences.get().ownerName} asks about them:\n${this.reports(last, this.room().recall)}`);
    }
    return `<notes>\nFrom your own desk, not from ${this.preferences.get().ownerName}.\n\n${parts.join('\n\n')}\n</notes>`;
  }
}

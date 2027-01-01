import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { Agent, Attachment, Mission, MissionStatus, Step, Thread } from '@shared/types';
import type { Registry } from './agents/registry';
import type { Bus } from './bus';
import { opensFiles, toProblem, Trouble } from './connect/connector';
import { foldersOf, present } from './given';
import type { Plan, PlannedStep } from './head/blocks';
import { agentPrompt, briefFor, reportOf } from './head/prompts';
import type { Preferences } from './settings';
import { slug, type Skills } from './skills';
import type { Store } from './store';
import type { Errand, Reply, Talk } from './talk';
import type { Threads } from './threads';

const AT_ONCE = 4;
const MAX_STEPS = 8;
const FEED_LIMIT = 12_000;
const SECOND_TRY_MS = 3000;
const CLOSING_MS = 3000;
const ENDED = new Set<Step['status']>(['reported', 'skipped', 'stopped']);
const UNDER_WAY = new Set<MissionStatus>(['working', 'stuck', 'reading']);

interface Proposal {
  thread: Thread;
  request: string;
  plan: Plan;
  files: Attachment[];
  /** Agents that can be given a step. */
  cast: Agent[];
  demo: boolean;
}

interface Run {
  mission: Mission;
  agentId: string;
  stop: AbortController;
}

/**
 * Carries plans out. Steps run side by side unless one needs another's report, each agent does one thing at a time,
 * and a mission only ends when every step is accounted for. There is one live copy of each mission.
 */
export class Missions {
  /** Called when every step has ended and the reports are ready to be read. */
  onReports: (mission: Mission) => Promise<void> = async () => undefined;

  private all: Map<string, Mission>;
  private running = new Map<Step, Run>();

  constructor(
    private store: Store,
    private bus: Bus,
    private registry: Registry,
    private threads: Threads,
    private talk: Talk,
    private skills: Skills,
    private preferences: Preferences,
  ) {
    this.all = new Map(store.missions().map((mission) => [mission.id, mission]));
    // Work that was under way when Brahma closed is kept, and can be resumed.
    for (const mission of this.all.values()) {
      if (!UNDER_WAY.has(mission.status)) continue;
      for (const step of mission.steps) if (step.status === 'working') step.status = 'stopped';
      mission.status = 'stopped';
      store.saveMission(mission);
    }
  }

  /** Newest first. */
  list(): Mission[] {
    return [...this.all.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  find(id: string | undefined): Mission | undefined {
    return id === undefined ? undefined : this.all.get(id);
  }

  get(id: string): Mission {
    const mission = this.all.get(id);
    if (!mission) throw new Trouble({ title: 'That task is gone', fix: 'It was deleted with its conversation.' });
    return mission;
  }

  private step(mission: Mission, id: string): Step {
    const step = mission.steps.find((candidate) => candidate.id === id);
    if (!step) throw new Trouble({ title: 'That step is gone', fix: 'The plan changed.' });
    return step;
  }

  private save(mission: Mission): void {
    if (!this.all.has(mission.id)) return;
    this.store.saveMission(mission);
    this.bus.emit({ type: 'mission', mission });
  }

  get busy(): boolean {
    return this.running.size > 0;
  }

  /** Stops and forgets the missions of a conversation that is about to be deleted. */
  forget(threadId: string): void {
    for (const mission of this.list()) {
      if (mission.threadId !== threadId) continue;
      this.stop(mission.id);
      this.all.delete(mission.id);
    }
  }

  /** The plan in a thread that is still waiting for a yes. */
  proposedIn(threadId: string): Mission | undefined {
    return this.list().find((mission) => mission.threadId === threadId && mission.status === 'proposed');
  }

  /** What the brain should know about: everything unfinished, and the last task of this thread. */
  relevantTo(threadId: string): Mission[] {
    const real = this.list().filter((mission) => !mission.demo);
    const last = real.find((mission) => mission.threadId === threadId);
    return real.filter((mission) => mission === last || UNDER_WAY.has(mission.status)).slice(0, 5);
  }

  /* ---------- Plans ---------- */

  propose({ thread, request, plan, files, cast, demo }: Proposal): Mission {
    // A new plan replaces one that never got a yes.
    const older = this.proposedIn(thread.id);
    if (older) this.end(older, 'stopped');
    const mission: Mission = {
      id: randomUUID(),
      threadId: thread.id,
      title: plan.title,
      request,
      status: 'proposed',
      folder: thread.folder ?? this.newFolder(plan.title),
      ownFolder: Boolean(thread.folder),
      attachments: files,
      demo,
      steps: this.castSteps(plan.steps, cast),
      createdAt: Date.now(),
    };
    this.all.set(mission.id, mission);
    this.save(mission);
    return mission;
  }

  private newFolder(title: string): string {
    const day = new Date().toLocaleDateString('sv-SE');
    const name = path.join(this.preferences.get().missionsFolder, `${day}-${slug(title) || 'task'}`);
    const taken = (folder: string) => existsSync(folder) || this.list().some((mission) => mission.folder === folder);
    let folder = name;
    for (let count = 2; taken(folder); count++) folder = `${name}-${count}`;
    return folder;
  }

  /** Makes a plan safe to run: real agents, unique ids, and no step that waits for itself. */
  private castSteps(planned: PlannedStep[], cast: Agent[]): Step[] {
    // A name in another script leaves nothing of itself in a slug.
    const plain = (name: string) => slug(name) || name.trim().toLowerCase();
    const resolve = (name: string) => cast.find((agent) => agent.id === plain(name) || plain(agent.name) === plain(name));
    const ids = new Map(planned.map((step, index) => [step.id, String(index + 1)]));
    const known = new Set(this.skills.enabled().map((skill) => skill.name));
    return planned.slice(0, MAX_STEPS).map((step, index) => {
      const agent = resolve(step.agent) ?? cast.find((candidate) => candidate.id === 'claude') ?? cast[0]!;
      return {
        id: String(index + 1),
        agentId: agent.id,
        title: step.title,
        brief: step.brief,
        why: step.why,
        // Only earlier steps count, so a muddled plan can never wait in a circle.
        dependsOn: step.after.map((id) => ids.get(id)).filter((id): id is string => Number(id) < index + 1),
        skills: step.skills.filter((name) => known.has(name)),
        status: 'waiting',
      };
    });
  }

  change(id: string, changes: Pick<Step, 'id' | 'agentId' | 'title' | 'brief'>[]): void {
    const mission = this.get(id);
    if (mission.status !== 'proposed') return;
    const kept = mission.steps.filter((step) => changes.some((change) => change.id === step.id));
    mission.steps = kept.map((step) => {
      const { agentId, title, brief } = changes.find((change) => change.id === step.id)!;
      const dependsOn = step.dependsOn.filter((need) => kept.some((other) => other.id === need));
      return { ...step, agentId: this.registry.get(agentId).id, title, brief, dependsOn };
    });
    if (mission.steps.length === 0) return this.end(mission, 'stopped');
    this.save(mission);
  }

  /* ---------- Steering ---------- */

  start(id: string): void {
    const mission = this.get(id);
    if (mission.status === 'proposed') this.goOn(mission);
  }

  stop(id: string): void {
    const mission = this.get(id);
    if (mission.status === 'done' || mission.status === 'stopped') return;
    for (const step of mission.steps) {
      if (['waiting', 'working', 'needs-you'].includes(step.status)) step.status = 'stopped';
    }
    this.end(mission, 'stopped');
    for (const run of this.running.values()) if (run.mission === mission) run.stop.abort(new Error('Stopped'));
  }

  async stopAll(): Promise<void> {
    for (const mission of this.all.values()) if (mission.status === 'working') this.stop(mission.id);
    for (let waited = 0; this.busy && waited < CLOSING_MS; waited += 50) await wait(50);
  }

  resume(id: string): void {
    const mission = this.get(id);
    for (const step of mission.steps) if (step.status === 'stopped' || step.status === 'failed') reset(step);
    this.goOn(mission);
  }

  retry(id: string, stepId: string, agentId?: string): void {
    const mission = this.get(id);
    const step = this.step(mission, stepId);
    if (agentId) step.agentId = this.registry.get(agentId).id;
    reset(step);
    this.goOn(mission);
  }

  skip(id: string, stepId: string): void {
    const mission = this.get(id);
    const step = this.step(mission, stepId);
    if (ENDED.has(step.status)) return;
    step.status = 'skipped';
    this.running.get(step)?.stop.abort(new Error('Skipped'));
    this.goOn(mission);
  }

  /** The owner brings back an answer from an agent that works by hand-off. */
  paste(id: string, stepId: string, text: string): void {
    const mission = this.get(id);
    const step = this.step(mission, stepId);
    if (step.status !== 'needs-you') return;
    Object.assign(step, { status: 'reported', report: text, endedAt: Date.now() });
    this.goOn(mission);
  }

  private goOn(mission: Mission): void {
    mission.status = 'working';
    mission.endedAt = undefined;
    this.save(mission);
    this.advance(mission);
  }

  private end(mission: Mission, status: MissionStatus): void {
    mission.status = status;
    mission.endedAt = Date.now();
    this.save(mission);
  }

  /* ---------- Running ---------- */

  /** Starts whatever can start now, and notices when there is nothing left to wait for. */
  private advance(mission: Mission): void {
    if (mission.status !== 'working') return;
    const open = mission.steps.filter(
      (step) => step.status === 'waiting' && step.dependsOn.every((id) => ENDED.has(this.step(mission, id).status)),
    );
    for (const step of open) if (this.hasRoomFor(mission, step)) this.begin(mission, step);
    if (mission.steps.every((step) => ENDED.has(step.status))) return void this.read(mission);
    const active = mission.steps.some((step) => step.status === 'working' || step.status === 'needs-you');
    if (!active && open.length === 0) {
      mission.status = 'stuck';
      this.save(mission);
    }
  }

  private hasRoomFor(mission: Mission, step: Step): boolean {
    const runs = [...this.running.values()];
    if (runs.length >= AT_ONCE || runs.some((run) => run.agentId === step.agentId)) return false;
    // In the owner's own project, agents take turns so they can't undo each other's changes.
    return !mission.ownFolder || !runs.some((run) => run.mission.folder === mission.folder);
  }

  private begin(mission: Mission, step: Step): void {
    const run: Run = { mission, agentId: step.agentId, stop: new AbortController() };
    this.running.set(step, run);
    Object.assign(step, { status: 'working', startedAt: Date.now() });
    this.save(mission);
    this.carryOut(mission, step, run.stop.signal)
      .catch((error: unknown): Partial<Step> => ({ status: 'failed', problem: toProblem(error, 'Brahma') }))
      .then((outcome) => this.settle(run, step, outcome));
  }

  private async carryOut(mission: Mission, step: Step, signal: AbortSignal): Promise<Partial<Step>> {
    const agent = this.registry.get(step.agentId);
    const thread = this.threadFor(mission, step, agent);
    const handoff = agent.connection?.kind === 'handoff';
    if (this.store.messages(thread.id).length === 0) {
      const text = await this.brief(mission, step, agent);
      const handoffUrl = handoff ? this.registry.link(agent).option.openUrl : undefined;
      this.threads.add({ threadId: thread.id, author: 'brahma', fromHead: true, missionId: mission.id, text, handoffUrl });
    }
    if (handoff) return { status: 'needs-you', handoffUrl: this.registry.link(agent).option.openUrl };
    await mkdir(mission.folder, { recursive: true });
    const reply = await this.tryTwice({
      agent,
      thread,
      system: agentPrompt(agent, this.preferences.get().ownerName, mission.folder, true),
      folder: mission.folder,
      ownFolder: mission.ownFolder,
      reads: [...foldersOf(mission.attachments), ...this.skills.foldersOf(step.skills ?? [])],
      demo: mission.demo,
      signal,
    });
    if (reply.problem) return { status: 'failed', problem: reply.problem };
    return { status: 'reported', report: reply.report, usage: reply.message.usage };
  }

  /** Busy servers and dropped connections often clear up by themselves, so try once more before asking the owner. */
  private async tryTwice(errand: Errand): Promise<Reply> {
    const first = await this.talk.reply(errand);
    if (first.problem?.action !== 'retry' || errand.signal.aborted) return first;
    await wait(SECOND_TRY_MS, undefined, { signal: errand.signal }).catch(() => undefined);
    if (errand.signal.aborted) return first;
    this.threads.drop(first.message);
    return this.talk.reply(errand);
  }

  /** Another try by the same agent goes on in the same thread, so it can build on what it already did. */
  private threadFor(mission: Mission, step: Step, agent: Agent): Thread {
    const earlier = this.threads.list().find((thread) => thread.id === step.threadId);
    if (earlier?.channel === agent.id) {
      for (const message of this.store.messages(earlier.id)) {
        if (message.author === agent.id && message.state !== 'done') this.threads.drop(message);
      }
      return earlier;
    }
    const origin = { title: step.title, missionId: mission.id, stepId: step.id, folder: mission.folder };
    const thread = this.threads.create(agent.id, origin);
    step.threadId = thread.id;
    this.save(mission);
    return thread;
  }

  private async brief(mission: Mission, step: Step, agent: Agent): Promise<string> {
    const feeds = step.dependsOn
      .map((id) => this.step(mission, id))
      .map((source) => reportOf(source, this.nameOf(source.agentId), FEED_LIMIT))
      .join('\n\n');
    const skills = await this.skills.instructions(step.skills ?? []);
    const files = await present(mission.attachments, opensFiles(agent.connection));
    return briefFor({ mission, step, feeds, skills, files });
  }

  private settle(run: Run, step: Step, outcome: Partial<Step>): void {
    // A step that was stopped, skipped or given to someone else in the meantime no longer listens to this run.
    if (this.running.get(step) === run) {
      this.running.delete(step);
      if (step.status === 'working') {
        const ended = outcome.status !== 'needs-you';
        Object.assign(step, outcome, ended && { endedAt: Date.now() });
      }
      this.save(run.mission);
    }
    // An agent just became free, so other missions may be able to move too. Oldest first.
    for (const other of this.list().reverse()) this.advance(other);
  }

  private async read(mission: Mission): Promise<void> {
    mission.status = 'reading';
    this.save(mission);
    await this.onReports(mission);
    // A step may have been tried again while the reports were being read.
    if (this.find(mission.id)?.status === 'reading') this.end(mission, 'done');
  }

  nameOf = (agentId: string): string => (this.registry.has(agentId) ? this.registry.get(agentId).name : agentId);

  /** What a working agent is doing this second. */
  doing = (step: Step): string | undefined => {
    const message = step.threadId ? this.store.messages(step.threadId).at(-1) : undefined;
    return message?.activity?.at(-1)?.label;
  };
}

function reset(step: Step): void {
  Object.assign(step, { status: 'waiting', report: undefined, problem: undefined, startedAt: undefined, endedAt: undefined });
}

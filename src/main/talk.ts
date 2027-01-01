import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Access, Agent, Approval, Message, Problem, Thread } from '@shared/types';
import type { Registry } from './agents/registry';
import type { Approvals } from './approvals';
import { connectorFor } from './connect';
import { DENY, type Job, type JobResult, opensFiles, toProblem, type Turn } from './connect/connector';
import { withFiles } from './given';
import { demoReport, typeOut } from './head/demo';
import type { Preferences } from './settings';
import type { Skills } from './skills';
import type { Store } from './store';
import type { LiveMessage, Threads } from './threads';

export interface Errand {
  agent: Agent;
  thread: Thread;
  system: string;
  folder: string;
  /** True when the owner chose this folder, so the agent may follow the project's own settings. */
  ownFolder: boolean;
  /** More folders the agent may read. */
  reads: string[];
  /** True to play an answer through without asking anyone. */
  demo: boolean;
  signal: AbortSignal;
}

export interface Reply {
  message: Message;
  report: string;
  problem?: Problem;
}

/** Has one agent answer in one thread, and keeps everything it does visible while it works. */
export class Talk {
  constructor(
    private store: Store,
    private threads: Threads,
    private registry: Registry,
    private approvals: Approvals,
    private skills: Skills,
    private preferences: Preferences,
  ) {}

  async reply(errand: Errand): Promise<Reply> {
    const { agent, thread, demo, signal } = errand;
    const live = this.threads.write({
      threadId: thread.id,
      author: agent.id,
      missionId: thread.missionId,
      ...(demo && { demo }),
    });
    try {
      const turns = await this.turnsIn(thread, agent, live.message.id);
      const result = demo ? await this.pretend(errand, turns, live) : await this.work(errand, turns, live);
      const message = live.finish({ usage: result.usage });
      this.threads.touch(thread);
      return { message, report: result.report || message.text };
    } catch (error) {
      if (signal.aborted) return { message: live.finish({ state: 'stopped' }), report: '' };
      const problem = toProblem(error, agent.name);
      return { message: live.finish({ state: 'failed', problem }), report: '', problem };
    }
  }

  private async pretend({ agent, thread, signal }: Errand, turns: Turn[], live: LiveMessage): Promise<JobResult> {
    const report = demoReport(agent, thread.missionId ? thread.title : turns.at(-1)!.text);
    await typeOut(report, signal, (text) => live.say(text));
    return { report };
  }

  private async work(errand: Errand, turns: Turn[], live: LiveMessage): Promise<JobResult> {
    const { agent, thread, folder, signal } = errand;
    const link = this.registry.link(agent);
    const connector = connectorFor(link.connection.kind)!;
    await mkdir(folder, { recursive: true });
    const team = agent.team ?? [];
    const sessionKey = `${link.connection.kind}|${folder}`;
    const kept = this.store.session(thread.id);
    const job: Job = {
      system: errand.system,
      turns,
      session: kept?.key === sessionKey ? kept.id : undefined,
      folder,
      reads: [...errand.reads, ...this.skills.foldersOf(this.skills.askedFor(turns.at(-1)!.text))],
      access: await this.accessFor(errand),
      team,
      pluginFolder: link.connection.kind === 'claude-code' ? await this.skills.pluginFor(team) : undefined,
      inProject: errand.ownFolder && (await this.trusts(errand)),
      thinkOnly: false,
      signal,
      on: (event) => {
        if (event.type === 'text') live.say(event.text);
        else if (event.type === 'activity') live.show(event.activity);
        else if (event.type === 'model') live.message.model = event.model;
        else this.store.saveSession(thread.id, { key: sessionKey, id: event.id });
      },
      ask: (ask) => this.ask(errand, ask),
    };
    try {
      return await connector.run(link, job);
    } catch (error) {
      // The agent may have thrown away its side of an old conversation. Brahma has its own copy, so start afresh.
      const nothingYet = !live.message.text && !live.message.activity?.length;
      if (!job.session || !nothingYet || signal.aborted) throw error;
      return connector.run(link, { ...job, session: undefined });
    }
  }

  /** What lies in the working folder is named from there, which is easier to read and to judge. */
  private ask({ agent, thread, folder, signal }: Errand, ask: Omit<Approval, 'id' | 'at' | 'agentId' | 'threadId'>) {
    // A file in the working folder is named from there. Anywhere else, the whole path is what matters.
    const near = path.relative(folder, ask.detail ?? '');
    const detail = near && !near.startsWith('..') && !path.isAbsolute(near) && path.isAbsolute(ask.detail!) ? near : ask.detail;
    return this.approvals.ask({ ...ask, detail, agentId: agent.id, threadId: thread.id, missionId: thread.missionId }, signal);
  }

  /** Codex can't stop in the middle to ask, so for a step it is asked up front, and in a chat it only reads. */
  private async accessFor(errand: Errand): Promise<Access> {
    const { agent, thread, folder } = errand;
    if (agent.access !== 'ask' || agent.connection?.kind !== 'codex') return agent.access;
    if (!thread.missionId) return 'read';
    const answer = await this.ask(errand, {
      title: `${agent.name} wants to create and change files for this step`,
      detail: folder,
      options: [{ id: 'allow', label: 'Allow for this step', tone: 'allow' }, DENY],
    });
    return answer.optionId === 'allow' ? 'edit' : 'read';
  }

  /** Programs follow settings and hooks saved in a project, so its owner has to vouch for the folder once. */
  private async trusts(errand: Errand): Promise<boolean> {
    const { agent, folder } = errand;
    const { trustedFolders } = this.preferences.get();
    if (trustedFolders.some((trusted) => folder === trusted || folder.startsWith(trusted + path.sep))) return true;
    const answer = await this.ask(errand, {
      title: 'Do you trust what is in this folder?',
      detail: `${folder}\n\n${agent.name} will follow the instructions and settings saved inside it, and these can run commands. Say yes only if you know where the folder came from.`,
      options: [
        { id: 'trust', label: 'Yes, I trust it', tone: 'allow' },
        { id: 'careful', label: 'Work there, but ignore its settings', tone: 'deny' },
      ],
    });
    if (answer.optionId !== 'trust') return false;
    this.preferences.change({ trustedFolders: [...this.preferences.get().trustedFolders, folder] });
    return true;
  }

  private async turnsIn(thread: Thread, agent: Agent, writing: string): Promise<Turn[]> {
    const canOpen = opensFiles(agent.connection);
    const said = this.store
      .messages(thread.id)
      .filter((message) => message.id !== writing && message.text && message.state !== 'failed');
    const turns = await Promise.all(
      said.map(async (message): Promise<Turn> =>
        message.author === agent.id
          ? { role: 'assistant', text: message.text }
          : { role: 'user', text: await withFiles(message, canOpen) },
      ),
    );
    const last = turns.at(-1);
    const skills = await this.skills.instructions(this.skills.askedFor(last?.text ?? ''));
    if (last && skills) last.text += `\n\n${skills}`;
    return turns;
  }
}

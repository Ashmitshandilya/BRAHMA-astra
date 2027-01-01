import { randomUUID } from 'node:crypto';
import { mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Api, ApiMethod, SendInput } from '@shared/api';
import { type Bootstrap, HEAD, type Message, type Thread, type VoiceStatus } from '@shared/types';
import { PLUGINS, CUSTOM } from './agents/catalog';
import { Trouble } from './connect/connector';
import type { Core } from './core';
import { describeDrop } from './given';
import { agentPrompt } from './head/prompts';
import { slug } from './skills';

/** What only the desktop around the window can do. */
export interface Desk {
  version: string;
  voice: {
    status(): VoiceStatus;
    install(): void;
    remove(): Promise<void>;
    open(): Promise<void>;
    close(): void;
  };
  pickFolder(title: string): Promise<string | null>;
  pickFiles(): Promise<string[]>;
  pickSave(name: string): Promise<string | null>;
  save(file: string, text: string): Promise<void>;
  show(path: string): Promise<void>;
  openLink(url: string): void;
  copy(text: string): void;
}

type Handlers = { [K in ApiMethod]: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>> };

const MAX_FILES = 200;

/** Everything the window can ask for. */
export function createApi(core: Core, desk: Desk): Handlers {
  const { store, registry, threads, missions, skills, preferences, head, talk, approvals, given } = core;
  /** Agents answering in their own channels. */
  const answering = new Map<string, AbortController>();

  const messageOf = (id: string): Message => {
    const message = store.message(id);
    if (!message) throw new Trouble({ title: 'That message is gone', fix: 'It was deleted.' });
    return message;
  };

  async function send({ channel, threadId, text, attachments = [], folder, spoken }: SendInput) {
    const thread = threadId ? threads.get(threadId) : threads.create(channel);
    if (answering.has(thread.id)) {
      throw new Trouble({ title: 'This agent is still answering', fix: 'Wait for it to finish, or stop it first.' });
    }
    if (folder !== undefined) thread.folder = folder || undefined;
    const files = await given.copy(thread.id, randomUUID(), attachments).catch((error: unknown) => {
      if (!threadId) threads.remove(thread.id);
      throw error;
    });
    const agent = channel === HEAD ? undefined : registry.get(channel);
    const handoffUrl = agent?.connection?.kind === 'handoff' ? registry.link(agent).option.openUrl : undefined;
    const message = threads.add({
      threadId: thread.id,
      author: 'owner',
      text,
      ...(files.length && { attachments: files }),
      ...(spoken && { spoken }),
      handoffUrl,
    });
    threads.touch(thread, text);
    if (!agent) void head.receive(thread, message);
    else if (!handoffUrl) void answer(thread);
    return { threadId: thread.id };
  }

  /** Lets an agent answer the last message in its own channel. */
  async function answer(thread: Thread): Promise<void> {
    const agent = registry.get(thread.channel);
    const { missionsFolder, ownerName } = preferences.get();
    const folder = thread.folder ?? agent.folder ?? path.join(missionsFolder, slug(agent.name) || agent.id);
    const mission = missions.find(thread.missionId);
    const stop = new AbortController();
    answering.set(thread.id, stop);
    try {
      await talk.reply({
        agent,
        thread,
        system: agentPrompt(agent, ownerName, folder, false),
        folder,
        ownFolder: thread.missionId ? mission?.ownFolder === true : Boolean(thread.folder ?? agent.folder),
        reads: store.messages(thread.id).flatMap((said) => (said.attachments ?? []).map((file) => path.dirname(file.path))),
        demo: !agent.connection,
        signal: stop.signal,
      });
    } finally {
      answering.delete(thread.id);
    }
  }

  return {
    bootstrap: (): Bootstrap => ({
      version: desk.version,
      settings: preferences.get(),
      brain: head.status(),
      agents: registry.list(),
      catalog: [...PLUGINS, ...CUSTOM],
      threads: threads.list(),
      missions: missions.list(),
      approvals: approvals.list(),
      skills: skills.list(),
      memory: store.memory(),
      voice: desk.voice.status(),
    }),

    send,
    stop(threadId) {
      head.stop(threadId);
      answering.get(threadId)?.abort(new Error('Stopped'));
      const { missionId, stepId } = threads.get(threadId);
      if (stepId && missions.find(missionId)?.steps.some((step) => step.id === stepId && step.status === 'working')) {
        missions.skip(missionId!, stepId);
      }
    },
    retry(messageId) {
      const message = messageOf(messageId);
      if (message.author === 'brahma') return void head.retry(message);
      const thread = threads.get(message.threadId);
      if (missions.find(thread.missionId)?.steps.some((step) => step.id === thread.stepId && step.status !== 'reported')) {
        return missions.retry(thread.missionId!, thread.stepId!);
      }
      threads.drop(message);
      void answer(thread);
    },

    openThread: (id) => threads.messages(id),
    newThread: (channel) => threads.create(channel),
    renameThread(id, title) {
      const thread = threads.get(id);
      thread.title = title.trim() || thread.title;
      threads.save(thread);
    },
    async deleteThread(id) {
      head.stop(id);
      answering.get(id)?.abort(new Error('Deleted'));
      missions.forget(id);
      threads.remove(id);
      await given.forget(id);
    },

    startMission: (id) => missions.start(id),
    changeSteps: (id, steps) => missions.change(id, steps),
    stopMission: (id) => missions.stop(id),
    resumeMission: (id) => missions.resume(id),
    retryStep: (id, step, agent) => missions.retry(id, step, agent),
    skipStep: (id, step) => missions.skip(id, step),
    pasteReply(threadId, text) {
      const thread = threads.get(threadId);
      threads.add({ threadId, author: thread.channel, missionId: thread.missionId, text });
      threads.touch(thread);
      if (thread.missionId && thread.stepId) missions.paste(thread.missionId, thread.stepId, text);
    },
    async missionFiles(id) {
      const { folder, ownFolder } = missions.get(id);
      if (ownFolder) return []; // The owner's own project holds far more than what this task made.
      const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
      const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
        .filter((file) => !/(^|[\\/])(node_modules|\.git)[\\/]/.test(file));
      const dated = await Promise.all(files.slice(0, MAX_FILES).map(async (file) => ({ file, at: (await stat(path.join(folder, file))).mtimeMs })));
      return dated.sort((a, b) => b.at - a.at).map(({ file }) => file);
    },

    answerApproval: (id, reply) => approvals.answer(id, reply),

    connectAgent: (id, connection, key) => registry.connect(id, connection, key),
    disconnectAgent: (id) => registry.disconnect(id),
    changeAgent: (id, change) => registry.change(id, change),
    checkAgent: (id) => registry.check(id),
    findAgents: () => registry.find(),
    listModels: (id, connection, key) => registry.models(id, connection, key),
    addAgent: (def) => registry.add(def),
    removeAgent: (id) => registry.remove(id),

    readSkill: (name) => skills.read(name),
    saveSkill: (text) => skills.save(text),
    importSkill: (from) => skills.import(from),
    enableSkill: (name, enabled) => skills.enable(name, enabled),
    removeSkill: (name) => skills.remove(name),
    learnSkill: (missionId) => void head.learn(missions.get(missionId)),

    remember(text) {
      const note = { id: randomUUID(), text: text.trim(), at: Date.now() };
      store.saveNote(note);
      core.bus.emit({ type: 'memory', memory: store.memory() });
      return note;
    },
    forget(id) {
      store.deleteNote(id);
      core.bus.emit({ type: 'memory', memory: store.memory() });
    },

    changeSettings: (change) => preferences.change(change),

    installVoice: () => desk.voice.install(),
    removeVoice: () => desk.voice.remove(),
    async openVoice() {
      await desk.voice.open();
      head.onCall = true;
    },
    closeVoice() {
      head.onCall = false;
      desk.voice.close();
    },

    pickFolder: (title) => desk.pickFolder(title),
    pickFiles: async () => (await describeDrop(await desk.pickFiles())).files,
    describePaths: (paths) => describeDrop(paths),
    async openPath(target) {
      if (target === preferences.get().missionsFolder) await mkdir(target, { recursive: true });
      await desk.show(target);
    },
    openLink: (url) => desk.openLink(url),
    copy: (text) => desk.copy(text),
    async exportData() {
      const file = await desk.pickSave(`brahma-${new Date().toLocaleDateString('sv-SE')}.json`);
      if (!file) return null;
      const conversations = threads.list().map((thread) => ({ ...thread, messages: store.messages(thread.id) }));
      const everything = { conversations, missions: missions.list(), memory: store.memory() };
      await desk.save(file, JSON.stringify(everything, null, 2));
      return file;
    },
    async eraseData() {
      for (const { id } of threads.list()) {
        head.stop(id);
        answering.get(id)?.abort(new Error('Erased'));
        missions.forget(id);
        threads.remove(id);
      }
      store.erase();
      await given.forget();
      core.bus.emit({ type: 'memory', memory: [] });
    },
  };
}

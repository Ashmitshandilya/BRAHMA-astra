import type {
  Agent,
  AgentDef,
  AgentSetup,
  ApprovalAnswer,
  Attachment,
  Bootstrap,
  BrahmaEvent,
  Connection,
  MemoryNote,
  Message,
  ModelInfo,
  Problem,
  Settings,
  Skill,
  Step,
} from './types';

export interface SendInput {
  channel: string;
  threadId?: string;
  text: string;
  attachments?: Attachment[];
  /** Folder the conversation works in from now on. Empty means none. */
  folder?: string;
  spoken?: boolean;
}

/** What was dropped on the window: files to attach, and a folder to work in. */
export interface Dropped {
  files: Attachment[];
  folder?: string;
}

/** Every call the window can make. The names double as the channel names on the bridge. */
export interface Api {
  bootstrap(): Bootstrap;

  send(input: SendInput): { threadId: string };
  stop(threadId: string): void;
  retry(messageId: string): void;

  openThread(id: string): Message[];
  renameThread(id: string, title: string): void;
  deleteThread(id: string): void;

  startMission(id: string): void;
  changeSteps(id: string, steps: Pick<Step, 'id' | 'agentId' | 'title' | 'brief'>[]): void;
  stopMission(id: string): void;
  resumeMission(id: string): void;
  retryStep(missionId: string, stepId: string, agentId?: string): void;
  skipStep(missionId: string, stepId: string): void;
  /** Brings back an answer from an agent that works by hand-off. */
  pasteReply(threadId: string, text: string): void;
  /** Files that were made for a mission, newest first. */
  missionFiles(id: string): string[];

  answerApproval(id: string, answer: ApprovalAnswer): void;

  /** Connects an agent, and keeps its key if the service accepts it. Also works for one in the catalog that isn't here yet. */
  connectAgent(id: string, connection: Connection, key?: string): Agent;
  disconnectAgent(id: string): Agent;
  changeAgent(id: string, change: Partial<Omit<AgentSetup, 'connection'>>): Agent;
  checkAgent(id: string): Agent;
  /** Deletes an agent's key, and with it the connection that can't do without one. */
  forgetKey(id: string): Agent;
  listModels(id: string): ModelInfo[];
  addAgent(def: AgentDef): Agent;
  removeAgent(id: string): void;

  readSkill(name: string): string;
  saveSkill(text: string): Skill;
  importSkill(path: string): Skill;
  enableSkill(name: string, enabled: boolean): void;
  removeSkill(name: string): void;
  learnSkill(missionId: string): void;

  remember(text: string): MemoryNote;
  forget(id: string): void;

  changeSettings(change: Partial<Settings>): Settings;

  installVoice(): void;
  removeVoice(): void;
  /** Starts a call. The window receives a direct line to the voice engine. */
  openVoice(): void;
  closeVoice(): void;

  pickFolder(title: string): string | null;
  pickFiles(): Attachment[];
  describePaths(paths: string[]): Dropped;
  openPath(path: string): void;
  openLink(url: string): void;
  copy(text: string): void;
  exportData(): string | null;
  eraseData(): void;
}

export type ApiMethod = keyof Api;

/** The same calls as seen from the window, where every one returns a promise. */
export type Calls = {
  [K in ApiMethod]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>>;
};

/** Errors lose their shape on the way to the window, so an answer carries the problem as data. */
export type Answer = { ok: true; value: unknown } | { ok: false; problem: Problem };

/** What the preload script gives the window. Nothing else crosses over. */
export interface Bridge {
  call(method: ApiMethod, args: unknown[]): Promise<Answer>;
  onEvent(listener: (event: BrahmaEvent) => void): void;
  /** Real path of a file dropped on the window. */
  pathOf(file: File): string;
}

export const API_METHODS: readonly ApiMethod[] = [
  'bootstrap',
  'send',
  'stop',
  'retry',
  'openThread',
  'renameThread',
  'deleteThread',
  'startMission',
  'changeSteps',
  'stopMission',
  'resumeMission',
  'retryStep',
  'skipStep',
  'pasteReply',
  'missionFiles',
  'answerApproval',
  'connectAgent',
  'disconnectAgent',
  'changeAgent',
  'checkAgent',
  'forgetKey',
  'listModels',
  'addAgent',
  'removeAgent',
  'readSkill',
  'saveSkill',
  'importSkill',
  'enableSkill',
  'removeSkill',
  'learnSkill',
  'remember',
  'forget',
  'changeSettings',
  'installVoice',
  'removeVoice',
  'openVoice',
  'closeVoice',
  'pickFolder',
  'pickFiles',
  'describePaths',
  'openPath',
  'openLink',
  'copy',
  'exportData',
  'eraseData',
];

import { create } from 'zustand';
import type {
  Activity,
  Agent,
  AgentDef,
  Attachment,
  Bootstrap,
  BrahmaEvent,
  Connection,
  ConnectionKind,
  Message,
  Mission,
  Problem,
  Step,
  Thread,
} from '@shared/types';
import { HEAD } from '@shared/types';
import { brahma, Failure } from './bridge';

/** Where the window is. */
export type Place =
  | { page: 'hub'; threadId?: string }
  | { page: 'agent'; id: string; threadId?: string }
  | { page: 'add'; keys?: boolean }
  | { page: 'library' | 'settings' };

export interface Draft {
  text: string;
  files: Attachment[];
  /** A folder that was chosen and not sent yet. Empty means no folder. */
  folder?: string;
}

export interface Notice extends Problem {
  id: number;
  tone: 'bad' | 'good';
}

interface State extends Bootstrap {
  place: Place;
  /** Messages of every conversation that was opened. */
  messages: Record<string, Message[]>;
  /** What each agent at work is doing this second, by conversation. */
  doing: Record<string, string>;
  /** Channels where something arrived that hasn't been seen. */
  unread: string[];
  drafts: Record<string, Draft>;
  /** Agents named in what is being typed right now. */
  named: string[];
  /** A call with Brahma: filling the window, or small while its owner looks around. */
  calling?: 'open' | 'small';
  /** The agent whose setup is open, and the way to connect it that was asked for. */
  tending?: { id: string; kind?: ConnectionKind };
  /** The report that is open. */
  reading?: { missionId: string; stepId: string };
  notices: Notice[];
}

/** Light that travels between Brahma and an agent: a step going out, or a report coming back. */
type Light = (agentId: string, way: 'out' | 'back') => void;
export const lights = new Set<Light>();

/* ---------- The store ---------- */

// Whatever happens while the first picture is being fetched is kept, so that nothing falls in between.
const early: BrahmaEvent[] = [];
let take = (event: BrahmaEvent): void => void early.push(event);
window.brahma.onEvent((event) => take(event));

const first = await brahma.bootstrap();

export const useBrahma = create<State>()(() => ({
  ...first,
  place: { page: 'hub' },
  messages: {},
  doing: {},
  unread: [],
  drafts: {},
  named: [],
  notices: [],
}));

const { getState: now, setState: change } = useBrahma;

/* ---------- Reading it ---------- */

export const useAgent = (id: string | undefined): Agent | undefined =>
  useBrahma((state) => state.agents.find((agent) => agent.id === id));

export const useMission = (id: string | undefined): Mission | undefined =>
  useBrahma((state) => state.missions.find((mission) => mission.id === id));

export const useThread = (id: string | undefined): Thread | undefined =>
  useBrahma((state) => state.threads.find((thread) => thread.id === id));

/** Which channel a place belongs to. */
export function channelOf(place: Place): string | undefined {
  if (place.page === 'hub') return HEAD;
  return place.page === 'agent' ? place.id : undefined;
}

export const threadOf = (place: Place): string | undefined => ('threadId' in place ? place.threadId : undefined);

/** The step an agent is busy with, if any. */
export function stepOf(agentId: string, missions: Mission[]): { mission: Mission; step: Step } | undefined {
  for (const mission of missions) {
    if (mission.status !== 'working') continue;
    const step = mission.steps.find((one) => one.agentId === agentId && (one.status === 'working' || one.status === 'needs-you'));
    if (step) return { mission, step };
  }
  return undefined;
}

/* ---------- Changing it ---------- */

const replace = <T extends { id: string }>(list: T[], item: T): T[] =>
  list.some(({ id }) => id === item.id) ? list.map((old) => (old.id === item.id ? item : old)) : [...list, item];

const without = <T>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

function receive(event: BrahmaEvent): void {
  const state = now();
  switch (event.type) {
    case 'message':
      return receiveMessage(event.message);
    case 'message-removed':
      return inThread(event.threadId, (list) => list.filter(({ id }) => id !== event.id));
    case 'delta':
      return onMessage(event.threadId, event.messageId, (message) => ({ ...message, text: message.text + event.text }));
    case 'activity':
      return receiveActivity(event.threadId, event.messageId, event.activity);
    case 'thread': {
      const threads = replace(state.threads, event.thread).sort((a, b) => b.updatedAt - a.updatedAt);
      return change({ threads });
    }
    case 'thread-removed': {
      change({ threads: state.threads.filter(({ id }) => id !== event.id), messages: without(state.messages, event.id) });
      change({ missions: state.missions.filter(({ threadId }) => threadId !== event.id) });
      if (threadOf(state.place) === event.id) go({ ...state.place, threadId: undefined } as Place);
      return;
    }
    case 'mission':
      return receiveMission(event.mission);
    case 'agent':
      return change({ agents: replace(state.agents, event.agent) });
    case 'agent-removed': {
      change({ agents: state.agents.filter(({ id }) => id !== event.id), tending: undefined });
      if (state.place.page === 'agent' && state.place.id === event.id) go({ page: 'hub' });
      return;
    }
    case 'approval':
      return change({ approvals: replace(state.approvals, event.approval) });
    case 'approval-closed':
      return change({ approvals: state.approvals.filter(({ id }) => id !== event.id) });
    case 'brain':
      return change({ brain: event.brain });
    case 'skills':
      return change({ skills: event.skills });
    case 'memory':
      return change({ memory: event.memory });
    case 'settings':
      return change({ settings: event.settings });
    case 'voice': {
      const fetched = state.voice.state === 'installing' && !state.calling;
      change({ voice: event.voice });
      if (fetched && event.voice.state === 'ready') tell({ title: 'Brahma has its voice', fix: 'Press Call Brahma whenever you like.', tone: 'good' });
      if (fetched && event.voice.state === 'failed') tell({ title: 'The voice didn’t arrive', fix: event.voice.detail!, tone: 'bad' });
      return;
    }
    case 'go':
      go(event.channel === HEAD ? { page: 'hub', threadId: event.threadId } : { page: 'agent', id: event.channel, threadId: event.threadId });
      if (event.call) change({ calling: 'open' });
  }
}

function inThread(threadId: string, edit: (list: Message[]) => Message[]): void {
  const { messages } = now();
  const list = messages[threadId];
  if (list) change({ messages: { ...messages, [threadId]: edit(list) } });
}

const onMessage = (threadId: string, id: string, edit: (message: Message) => Message): void =>
  inThread(threadId, (list) => list.map((message) => (message.id === id ? edit(message) : message)));

function receiveMessage(message: Message): void {
  const { threadId, state } = message;
  inThread(threadId, (list) => replace(list, message));
  if (state === 'streaming') return;
  const { doing, unread, threads, place, calling } = now();
  const channel = threads.find(({ id }) => id === threadId)?.channel;
  const heard = calling !== undefined && channel === HEAD;
  const missed = message.author !== 'owner' && !message.fromHead && !heard && threadOf(place) !== threadId;
  change({
    doing: without(doing, threadId),
    ...(channel && missed && !unread.includes(channel) && { unread: [...unread, channel] }),
  });
}

function receiveActivity(threadId: string, messageId: string, activity: Activity): void {
  onMessage(threadId, messageId, (message) => ({ ...message, activity: replace(message.activity ?? [], activity) }));
  change({ doing: { ...now().doing, [threadId]: activity.label } });
}

function receiveMission(mission: Mission): void {
  const { missions } = now();
  const before = missions.find(({ id }) => id === mission.id);
  change({ missions: before ? replace(missions, mission) : [mission, ...missions] });
  for (const step of mission.steps) {
    const old = before?.steps.find(({ id }) => id === step.id)?.status;
    if (old === step.status || !before) continue;
    if (step.status === 'working') for (const light of lights) light(step.agentId, 'out');
    if (step.status === 'reported') for (const light of lights) light(step.agentId, 'back');
  }
}

/* ---------- Moving around ---------- */

export function go(place: Place): void {
  const channel = channelOf(place);
  change({ place, reading: undefined, unread: now().unread.filter((seen) => seen !== channel) });
  const threadId = threadOf(place);
  if (threadId && !now().messages[threadId]) void open(threadId);
}

export async function open(threadId: string): Promise<void> {
  const list = await attempt(brahma.openThread(threadId));
  if (list) change({ messages: { ...now().messages, [threadId]: list } });
}

/** Opens an agent's channel at its newest conversation. */
export function visit(id: string): void {
  go({ page: 'agent', id, threadId: now().threads.find(({ channel }) => channel === id)?.id });
}

/* ---------- Looking after agents ---------- */

/** Opens an agent's setup. */
export const tend = (id: string, kind?: ConnectionKind): void => change({ tending: { id, kind } });

/** Connects an agent, and says so once it works. */
export async function connect({ id, name }: AgentDef, connection: Connection, key?: string): Promise<Agent | undefined> {
  const agent = await attempt(brahma.connectAgent(id, connection, key));
  if (agent?.health.state === 'ready') tell({ title: `${name} is connected`, fix: agent.health.detail, tone: 'good' });
  return agent;
}

/* ---------- Saying things ---------- */

const EMPTY: Draft = { text: '', files: [], folder: undefined };

/** Where the words typed here are kept until they are sent. */
export const draftKey = (place: Place): string => `${channelOf(place)}|${threadOf(place) ?? ''}`;

export const useDraft = (key: string): Draft => useBrahma((state) => state.drafts[key] ?? EMPTY);

export function writeDraft(key: string, edit: Partial<Draft>): void {
  const { drafts } = now();
  change({ drafts: { ...drafts, [key]: { ...(drafts[key] ?? EMPTY), ...edit } } });
}

/** Sends what was typed in a place, and moves to the conversation it starts. */
export async function send(place: Place, draft: Draft): Promise<void> {
  const key = draftKey(place);
  const channel = channelOf(place)!;
  const threadId = threadOf(place);
  const text = draft.text.trim();
  if (!text && draft.files.length === 0) return;
  writeDraft(key, EMPTY);
  const sent = await attempt(
    brahma.send({
      channel,
      threadId,
      text: text || 'Have a look at what I attached.',
      attachments: draft.files,
      folder: draft.folder,
    }),
  );
  if (!sent) return writeDraft(key, draft);
  if (!threadId && now().place === place) go({ ...place, threadId: sent.threadId } as Place);
}

/** Says something in the conversation that is open, as if it had been typed there. */
export const say = (threadId: string, text: string): Promise<unknown> => attempt(brahma.send({ channel: HEAD, threadId, text }));

/* ---------- Telling ---------- */

let notices = 0;

export function tell(notice: Omit<Notice, 'id'>): void {
  const id = ++notices;
  change({ notices: [...now().notices.slice(-2), { ...notice, id }] });
  setTimeout(() => hush(id), notice.tone === 'good' ? 3500 : 8000);
}

export const hush = (id: number): void => change({ notices: now().notices.filter((notice) => notice.id !== id) });

/** Waits for a call, and says so when it fails. */
export async function attempt<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work;
  } catch (error) {
    const problem = error instanceof Failure ? error.problem : { title: 'That didn’t work', fix: String(error) };
    tell({ ...problem, tone: 'bad' });
    return undefined;
  }
}

/* ---------- Catching up ---------- */

// Last of all, because this already needs everything above.
take = receive;
early.forEach(receive);

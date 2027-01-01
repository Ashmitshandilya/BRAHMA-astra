import type {
  Access,
  Activity,
  AgentQuestion,
  ApprovalAnswer,
  ApprovalOption,
  Connection,
  ConnectionKind,
  ConnectionOption,
  Health,
  ModelInfo,
  Problem,
  TeamMember,
  Usage,
} from '@shared/types';

/** Everything needed to reach an agent. */
export interface Link {
  name: string;
  connection: Connection;
  option: ConnectionOption;
  key?: string;
}

export interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

export type JobEvent =
  | { type: 'text'; text: string }
  | { type: 'activity'; activity: Omit<Activity, 'at'> }
  | { type: 'session'; id: string }
  | { type: 'model'; model: string };

/** Something the agent needs its owner to decide. */
export interface Ask {
  title: string;
  /** Shown word for word, such as the command it wants to run. */
  detail?: string;
  /** The whole path of the file it is about, if it is about one. */
  file?: string;
  options: ApprovalOption[];
  questions?: AgentQuestion[];
}

/** One piece of work for an agent: a chat reply, a step of a mission, or a thought of Brahma's. */
export interface Job {
  system: string;
  /** The conversation so far. The last turn is the new one and is always the user's. */
  turns: Turn[];
  /** Lets agents that keep their own history continue it. */
  session?: string;
  folder: string;
  /** More folders the agent may read, such as attachments. */
  reads: string[];
  access: Access;
  team: TeamMember[];
  /** Folder with Brahma's skills and team, in the format Claude Code loads natively. */
  pluginFolder?: string;
  /** True when the agent should follow the project's own settings and instructions. */
  inProject: boolean;
  /** True for the brain: no tools, no files, just thinking. */
  thinkOnly: boolean;
  signal: AbortSignal;
  on(event: JobEvent): void;
  ask(ask: Ask): Promise<ApprovalAnswer>;
}

export interface JobResult {
  /** The agent's final answer, without the remarks it made along the way. */
  report: string;
  usage?: Usage;
}

export interface Connector {
  check(link: Link): Promise<Health>;
  models(link: Link): Promise<ModelInfo[]>;
  run(link: Link, job: Job): Promise<JobResult>;
}

/** Agents that open and change files themselves. The others only ever see text. */
const WITH_FILES = new Set<ConnectionKind>(['claude-code', 'claude-code-key', 'codex', 'muse-code', 'acp', 'anthropic']);

export function opensFiles(connection: Connection | undefined): boolean {
  return connection !== undefined && WITH_FILES.has(connection.kind);
}

/** Claude Code, with its owner's sign-in or with a key. It loads Brahma's skills and its team by itself. */
export function isClaudeCode(connection: Connection | undefined): boolean {
  return connection?.kind === 'claude-code' || connection?.kind === 'claude-code-key';
}

/** An error with a plain explanation and a fix. */
export class Trouble extends Error {
  constructor(
    readonly problem: Problem,
    /** The number a service answered with, if that was the trouble. */
    readonly status?: number,
  ) {
    super(problem.title);
  }
}

export function toProblem(error: unknown, name: string): Problem {
  if (error instanceof Trouble) return error.problem;
  const text = error instanceof Error ? error.message : String(error);
  return { title: `${name} stopped with an error`, fix: text || 'Try again.', action: 'retry' };
}

/** A conversation as plain text, for agents that take one prompt and keep no history for us. */
export function asTranscript(turns: Turn[], name: string): string {
  const last = turns.at(-1);
  if (!last) return '';
  const earlier = turns.slice(0, -1);
  if (earlier.length === 0) return last.text;
  const lines = earlier.map((turn) => `${turn.role === 'user' ? 'User' : name}: ${turn.text}`);
  return `The conversation so far:\n\n${lines.join('\n\n')}\n\nThe user now says:\n\n${last.text}`;
}

/** Shortens a command or path so it fits on one line. */
export function oneLine(text: string, max = 120): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export const ALLOW_ONCE: ApprovalOption = { id: 'allow', label: 'Allow once', tone: 'allow' };
export const DENY: ApprovalOption = { id: 'deny', label: 'Don’t allow', tone: 'deny' };

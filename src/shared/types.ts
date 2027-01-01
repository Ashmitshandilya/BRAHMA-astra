/** The vocabulary shared by the main process and the window. */

/** Channel id of Brahma's Head, the hub. Every other channel id is an agent id. */
export const HEAD = 'brahma';

/* ---------- Agents ---------- */

export type ConnectionKind =
  | 'claude-code'
  | 'claude-code-key'
  | 'anthropic'
  | 'openai'
  | 'codex'
  | 'muse-code'
  | 'ollama'
  | 'acp'
  | 'handoff';

/** What using a connection costs its owner. */
export type Billing = 'plan' | 'per-use' | 'free';

/** One way an agent can be reached. */
export interface ConnectionOption {
  kind: ConnectionKind;
  label: string;
  note: string;
  billing: Billing;
  /** Default address for services reached over the network. */
  baseUrl?: string;
  /** True when the owner has to fill in the address, such as a home server. */
  asksForUrl?: boolean;
  /** Program and arguments for agents that run on this PC. */
  command?: string;
  args?: string[];
  /** The model to use as long as its owner hasn't chosen one. */
  model?: string;
  /** Page that opens for a hand-off. */
  openUrl?: string;
  /** Page where a key can be made. Empty when a key is possible but not needed. Only ways with this ever see the key. */
  keyUrl?: string;
  /** What to do when the program is missing or signed out. The owner runs these, never Brahma. */
  setup?: SetupStep[];
}

export interface SetupStep {
  text: string;
  command?: string;
  url?: string;
}

export interface TeamMember {
  name: string;
  does: string;
  instructions: string;
  /** Read-only members can look things up but never change a file. */
  readOnly: boolean;
}

export type Access = 'read' | 'ask' | 'edit';

/** The fixed part of an agent: who it is and how it can be reached. */
export interface AgentDef {
  id: string;
  name: string;
  role: string;
  blurb: string;
  /** Read by the brain when it decides who gets a step. */
  strengths: string;
  /** Key of an original mark, or empty for a letter mark. */
  mark: string;
  /** Colour of the agent's star. */
  hue: string;
  options: ConnectionOption[];
  /** Words the voice recogniser tends to hear instead of the name. */
  heardAs?: string[];
  plugin?: boolean;
}

export interface Connection {
  kind: ConnectionKind;
  model?: string;
  baseUrl?: string;
  command?: string;
  args?: string[];
}

/** The part of an agent its owner can change. */
export interface AgentSetup {
  connection?: Connection;
  access: Access;
  folder?: string;
  onBench: boolean;
  team?: TeamMember[];
}

type HealthState =
  | 'off'
  | 'checking'
  | 'ready'
  | 'missing'
  | 'signed-out'
  | 'needs-key'
  | 'unreachable';

export interface Health {
  state: HealthState;
  detail: string;
  billing?: Billing;
}

export interface Agent extends AgentDef, AgentSetup {
  health: Health;
  /** The end of the saved key, to tell one key from another. The key itself never reaches the window. */
  keyEnd?: string;
  /** A connection that is already installed and signed in on this PC, ready to be used. */
  found?: ConnectionKind;
}

export interface ModelInfo {
  id: string;
  label: string;
  note?: string;
}

/* ---------- Conversations ---------- */

export interface Thread {
  id: string;
  channel: string;
  title: string;
  /** Set when Brahma opened this thread to give an agent a step. */
  missionId?: string;
  stepId?: string;
  /** The folder this conversation works in, when its owner chose one. */
  folder?: string;
  createdAt: number;
  updatedAt: number;
}

export type ActivityKind = 'read' | 'edit' | 'run' | 'web' | 'team' | 'plan' | 'skill' | 'tool';

export interface Activity {
  id: string;
  kind: ActivityKind;
  label: string;
  detail?: string;
  state: 'running' | 'done' | 'failed';
  at: number;
}

export interface Usage {
  input: number;
  output: number;
  costUsd?: number;
}

/** A failure in plain words, with the one thing that fixes it. */
export interface Problem {
  title: string;
  fix: string;
  /** The technical reason, for whoever has to look into it. */
  reason?: string;
  action?: 'connect' | 'retry' | 'brain';
}

export interface Move {
  label: string;
  /** What gets sent to Brahma when the move is chosen. */
  say: string;
}

export interface Attachment {
  /** Path of a copy made for the agents, so they see what was attached and nothing next to it. */
  path: string;
  name: string;
}

export interface Message {
  id: string;
  threadId: string;
  /** 'owner', 'brahma' or an agent id. */
  author: string;
  at: number;
  text: string;
  state: 'streaming' | 'done' | 'stopped' | 'failed';
  demo?: boolean;
  spoken?: boolean;
  /** True on a brief that Brahma wrote to an agent. */
  fromHead?: boolean;
  attachments?: Attachment[];
  activity?: Activity[];
  missionId?: string;
  /** True on the message where Brahma reads the reports back. */
  digest?: boolean;
  moves?: Move[];
  remembered?: string[];
  skillDraft?: string;
  handoffUrl?: string;
  problem?: Problem;
  model?: string;
  usage?: Usage;
}

/* ---------- Missions ---------- */

export type MissionMode = 'ask' | 'go';

export type MissionStatus = 'proposed' | 'working' | 'stuck' | 'reading' | 'done' | 'stopped';

type StepStatus =
  | 'waiting'
  | 'working'
  | 'needs-you'
  | 'reported'
  | 'failed'
  | 'skipped'
  | 'stopped';

export interface Step {
  id: string;
  agentId: string;
  title: string;
  brief: string;
  /** Why this agent got the step, in the planner's words. */
  why?: string;
  dependsOn: string[];
  skills?: string[];
  status: StepStatus;
  threadId?: string;
  report?: string;
  problem?: Problem;
  handoffUrl?: string;
  startedAt?: number;
  endedAt?: number;
  usage?: Usage;
}

export interface Mission {
  id: string;
  threadId: string;
  title: string;
  request: string;
  status: MissionStatus;
  folder: string;
  /** True when the owner chose the folder, false when Brahma made it. */
  ownFolder: boolean;
  attachments: Attachment[];
  /** True when no AI was connected and the whole thing is only being played through. */
  demo: boolean;
  steps: Step[];
  createdAt: number;
  endedAt?: number;
}

/* ---------- Approvals ---------- */

export interface ApprovalOption {
  id: string;
  label: string;
  tone: 'allow' | 'always' | 'deny';
}

export interface AgentQuestion {
  question: string;
  header: string;
  options: { label: string; description?: string }[];
  multiple: boolean;
}

export interface Approval {
  id: string;
  agentId: string;
  threadId: string;
  missionId?: string;
  title: string;
  detail?: string;
  options: ApprovalOption[];
  questions?: AgentQuestion[];
  at: number;
}

export interface ApprovalAnswer {
  optionId?: string;
  /** Question text to chosen or typed answer. */
  answers?: Record<string, string>;
}

/* ---------- Skills and memory ---------- */

export interface Skill {
  name: string;
  description: string;
  /** 'brahma' lives in Brahma's library. Anything else was found on this PC. */
  source: 'brahma' | 'claude' | 'agents';
  path: string;
  enabled: boolean;
  files: string[];
  hasScripts: boolean;
}

export interface MemoryNote {
  id: string;
  text: string;
  at: number;
}

/* ---------- Settings and voice ---------- */

export interface Settings {
  ownerName: string;
  introSeen: boolean;
  /** Agent whose connection Brahma thinks with. Empty means pick the first that works. */
  brainAgentId: string;
  /** Model override for the brain. Empty means the agent's own choice. */
  brainModel: string;
  mode: MissionMode;
  missionsFolder: string;
  /** Folders the owner said agents may work in. */
  trustedFolders: string[];
  shortcut: string;
  openAtLogin: boolean;
  keepInTray: boolean;
  voice: number;
  voiceSpeed: number;
  motion: 'full' | 'calm';
}

export interface BrainStatus {
  agentId: string;
  label: string;
  model?: string;
  /** False while the connection it thinks with is being checked or is down. */
  ready: boolean;
  /** True when nothing is connected, so answers are only played through. */
  demo: boolean;
}

export interface VoiceStatus {
  state: 'missing' | 'installing' | 'ready' | 'failed';
  /** 0 to 1 while installing. */
  progress: number;
  megabytes: number;
  detail?: string;
}

/* ---------- What the window receives ---------- */

export interface Bootstrap {
  version: string;
  settings: Settings;
  brain: BrainStatus;
  agents: Agent[];
  catalog: AgentDef[];
  threads: Thread[];
  missions: Mission[];
  approvals: Approval[];
  skills: Skill[];
  memory: MemoryNote[];
  voice: VoiceStatus;
}

export type BrahmaEvent =
  | { type: 'message'; message: Message }
  | { type: 'message-removed'; threadId: string; id: string }
  | { type: 'delta'; threadId: string; messageId: string; text: string }
  | { type: 'activity'; threadId: string; messageId: string; activity: Activity }
  | { type: 'thread'; thread: Thread }
  | { type: 'thread-removed'; id: string }
  | { type: 'mission'; mission: Mission }
  | { type: 'agent'; agent: Agent }
  | { type: 'agent-removed'; id: string }
  | { type: 'brain'; brain: BrainStatus }
  | { type: 'approval'; approval: Approval }
  | { type: 'approval-closed'; id: string }
  | { type: 'skills'; skills: Skill[] }
  | { type: 'memory'; memory: MemoryNote[] }
  | { type: 'settings'; settings: Settings }
  | { type: 'voice'; voice: VoiceStatus }
  | { type: 'go'; channel: string; threadId?: string; call?: boolean };

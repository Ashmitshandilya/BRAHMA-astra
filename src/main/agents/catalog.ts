import type { AgentDef, ConnectionOption, SetupStep, TeamMember } from '@shared/types';

/* Ways to connect that more than one agent can use. */

const installClaudeCode: SetupStep = {
  text: 'Install Claude Code. Paste this into PowerShell:',
  command: 'irm https://claude.ai/install.ps1 | iex',
};

const claudeCode: ConnectionOption = {
  kind: 'claude-code',
  label: 'Claude Code on this PC',
  note: 'Uses the Claude sign-in you already have in Claude Code. Brahma never sees it.',
  billing: 'plan',
  command: 'claude',
  setup: [installClaudeCode, { text: 'Sign in:', command: 'claude auth login' }],
};

const ANTHROPIC_KEYS = 'https://platform.claude.com/keys/api-keys';

const claudeCodeKey: ConnectionOption = {
  kind: 'claude-code-key',
  label: 'Anthropic API key',
  note: 'Claude Code on this PC works with your key instead of your plan. Billed per use to your Claude Console account.',
  billing: 'per-use',
  command: 'claude',
  keyUrl: ANTHROPIC_KEYS,
  setup: [installClaudeCode],
};

const anthropic: ConnectionOption = {
  kind: 'anthropic',
  label: 'Anthropic API key',
  note: 'Nothing to install. Billed per use to your Claude Console account.',
  billing: 'per-use',
  keyUrl: ANTHROPIC_KEYS,
};

const codex: ConnectionOption = {
  kind: 'codex',
  label: 'Codex on this PC',
  note: 'Uses the ChatGPT sign-in you already have in Codex. Brahma never sees it.',
  billing: 'plan',
  command: 'codex',
  setup: [
    { text: 'Install Codex. Paste this into PowerShell:', command: 'irm https://chatgpt.com/codex/install.ps1 | iex' },
    { text: 'Sign in:', command: 'codex login' },
  ],
};

const ollama: ConnectionOption = {
  kind: 'ollama',
  label: 'Ollama',
  note: 'Free. Runs on this PC or on a home server, and nothing leaves your network.',
  billing: 'free',
  baseUrl: 'http://localhost:11434',
  asksForUrl: true,
  setup: [
    { text: 'Install Ollama on the machine that will run the model:', url: 'https://ollama.com/download' },
    { text: 'Download a model there, for example:', command: 'ollama pull gemma4' },
    {
      text: 'If it is a home server, let other machines in by setting this before Ollama starts:',
      command: 'OLLAMA_HOST=0.0.0.0',
    },
  ],
};

const openaiCompatible = (label: string, baseUrl: string, keyUrl: string, model?: string): ConnectionOption => ({
  kind: 'openai',
  label,
  note: 'Billed per use by the provider.',
  billing: 'per-use',
  baseUrl,
  keyUrl,
  model,
});

/* Claude's own team. The owner can change it. */

export const CLAUDE_TEAM: TeamMember[] = [
  {
    name: 'Scout',
    does: 'Finds facts, files and examples before building starts.',
    instructions:
      'You are Scout. Find what the builder needs before work starts: relevant files, facts, examples, constraints. Report only what you found and where, in a short list. Say plainly what you could not find.',
    readOnly: true,
  },
  {
    name: 'Maker',
    does: 'Builds one well-defined part.',
    instructions:
      'You are Maker. Build exactly the part you were given, to a finished standard, in the working folder. Do not widen the job. Report what you made, where it is, and how you checked it.',
    readOnly: false,
  },
  {
    name: 'Checker',
    does: 'Tests the result and looks for mistakes.',
    instructions:
      'You are Checker. Look at the finished work with fresh eyes. Compare it with what was asked, try it where you can, and report real problems in order of importance. If it is right, say so in one line.',
    readOnly: true,
  },
];

/* The five agents Brahma starts with. */

export const AGENTS: AgentDef[] = [
  {
    id: 'claude',
    name: 'Claude',
    role: 'Builder',
    blurb: 'Makes things: documents, designs, plans, tools. Runs its own team of sub-agents.',
    strengths:
      'Building and writing of every kind, and careful reasoning. Leads its own sub-agents, so give it whole deliverables rather than fragments. The main agent: when in doubt, it gets the step.',
    mark: 'arch',
    hue: '#ffab76',
    options: [claudeCode, anthropic],
    heardAs: ['clod', 'claud', 'clawed'],
  },
  {
    id: 'claude-duet',
    name: 'Claude Duet',
    role: 'Day runner',
    blurb: 'Keeps your day and your follow-ups moving from inside the Claude app.',
    strengths:
      'Calendar, inbox and follow-ups through the owner’s own connected apps. Works by hand-off: the owner carries the brief over and brings the answer back, so use it only for work that needs those apps.',
    mark: 'duet',
    hue: '#cbb8ff',
    options: [
      {
        kind: 'handoff',
        label: 'Hand over by copy and paste',
        note: 'Duet does not accept work from other programs yet. Brahma writes the brief and opens Duet, and you paste the reply back.',
        billing: 'plan',
        openUrl: 'https://claude.ai/duet',
      },
    ],
    heardAs: ['cloud duet', 'claude do it', 'cloud do it'],
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    role: 'Engineer',
    blurb: 'Works inside a project folder: reads the code, changes it, runs it.',
    strengths:
      'Software in an existing project folder: reading a codebase, fixing bugs, adding features, running tests and commands.',
    mark: 'prompt',
    hue: '#ff8f80',
    options: [claudeCode, claudeCodeKey],
    heardAs: ['cloud code', 'clod code', 'claude coat'],
  },
  {
    id: 'muse',
    name: 'Muse',
    role: 'Lead analyst',
    blurb: 'Looks into things first: compares, researches and finds the strongest lead.',
    strengths:
      'Lead analyst and lead provider: research, comparison, market and option analysis, finding leads and facts. Its report usually comes first and feeds the builder.',
    mark: 'lens',
    hue: '#8fbcff',
    options: [
      {
        kind: 'muse-code',
        label: 'Muse Code on this PC',
        note: 'Uses the Meta sign-in you already have in Muse Code. Brahma never sees it. On a subscription, Meta trains on what you send until you turn Contributor mode off: type /settings in Muse Code.',
        billing: 'plan',
        command: 'muse',
        setup: [
          {
            text: 'Install Muse Code. Paste this into PowerShell:',
            command: 'irm https://dev.meta.ai/install.ps1 | iex',
          },
          { text: 'Open it once and sign in when it asks:', command: 'muse' },
        ],
      },
      openaiCompatible('Meta API key', 'https://api.meta.ai/v1', 'https://dev.meta.ai', 'muse-spark-1.3'),
    ],
    heardAs: ['mousse', 'moose', 'mews'],
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    role: 'All-rounder',
    blurb: 'On the bench for now. Take it off the bench when you want it to get work.',
    strengths: 'A capable all-rounder for writing, analysis and a second opinion.',
    mark: 'ring',
    hue: '#bfe3dc',
    options: [
      codex,
      openaiCompatible('OpenAI API key', 'https://api.openai.com/v1', 'https://platform.openai.com/api-keys', 'gpt-6.2-sol'),
    ],
    heardAs: ['chat gpt', 'chat g p t', 'chat gbt'],
  },
];

/** Agents that start on the bench: they can be talked to, but get no steps. */
export const STARTS_ON_BENCH = new Set(['chatgpt']);

/* Ready-made entries for the plug-in registry. */

const acp = (label: string, command: string, args: string[], install: ConnectionOption['setup']): ConnectionOption => ({
  kind: 'acp',
  label,
  note: 'Uses the sign-in you already have in that program.',
  billing: 'plan',
  command,
  args,
  setup: install,
});

export const PLUGINS: AgentDef[] = [
  {
    id: 'gemma',
    name: 'Gemma',
    role: 'Local helper',
    blurb: 'A free model on your own hardware, through Ollama. Good for private or simple work.',
    strengths: 'Private and free. Short summaries, rewriting, sorting and simple questions. Not for long or difficult work.',
    mark: 'coil',
    hue: '#8fdcc4',
    options: [ollama],
    plugin: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    role: 'Second opinion',
    blurb: 'A low-cost reasoning model with an API key.',
    strengths: 'Step-by-step reasoning, maths and code review at low cost.',
    mark: 'depths',
    hue: '#7ea2ff',
    options: [
      openaiCompatible(
        'DeepSeek API key',
        'https://api.deepseek.com',
        'https://platform.deepseek.com/api_keys',
        'deepseek-flash',
      ),
    ],
    plugin: true,
  },
  {
    id: 'grok',
    name: 'Grok',
    role: 'Newsreader',
    blurb: 'xAI’s model with an API key.',
    strengths: 'General questions and a different point of view.',
    mark: 'flint',
    hue: '#e6ddd0',
    options: [
      openaiCompatible('xAI API key', 'https://api.grok.com/v1', 'https://console.x.ai/team/default/api-keys', 'grok-4.7'),
    ],
    plugin: true,
  },
  {
    id: 'gemini',
    name: 'Gemini',
    role: 'Researcher',
    blurb: 'Google’s model, with an API key or through the Gemini CLI on this PC.',
    strengths: 'Reading long documents and general research.',
    mark: '',
    hue: '#a9c4ff',
    options: [
      {
        ...openaiCompatible(
          'Gemini API key',
          'https://generativelanguage.googleapis.com/v1beta/openai',
          'https://aistudio.google.com/apikey',
          'gemini-flash-latest',
        ),
        note: 'Google lets you use some models free within limits, and then uses what you send to improve its products. On its paid plan it doesn’t, and you are billed per use.',
      },
      acp('Gemini CLI on this PC', 'gemini', ['--acp'], [
        { text: 'Install it with Node.js:', command: 'npm install -g @google/gemini-cli' },
        { text: 'Open it once and sign in:', command: 'gemini' },
      ]),
    ],
    plugin: true,
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    role: 'Engineer',
    blurb: 'The open-source coding agent, with any model you have set up in it.',
    strengths: 'Software in a project folder, with whichever model the owner chose.',
    mark: '',
    hue: '#d9d4c5',
    options: [
      acp('OpenCode on this PC', 'opencode', ['acp'], [
        { text: 'Install it:', url: 'https://opencode.ai' },
        { text: 'Sign in to a provider:', command: 'opencode auth login' },
      ]),
    ],
    plugin: true,
  },
];

/** The two blank entries for anything that is not on the list. */
export const CUSTOM: AgentDef[] = [
  {
    id: 'custom-service',
    name: '',
    role: 'Helper',
    blurb: 'Any service or local server that speaks the OpenAI format.',
    strengths: '',
    mark: '',
    hue: '#c3cbe0',
    options: [{ ...openaiCompatible('Service address', '', ''), asksForUrl: true }],
    plugin: true,
  },
  {
    id: 'custom-program',
    name: '',
    role: 'Helper',
    blurb: 'Any program on this PC that speaks the Agent Client Protocol.',
    strengths: '',
    mark: '',
    hue: '#c3cbe0',
    options: [
      {
        kind: 'acp',
        label: 'Program on this PC',
        note: 'Brahma starts the program and talks to it directly.',
        billing: 'free',
      },
    ],
    plugin: true,
  },
];

import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ActivityKind, AgentQuestion, ApprovalAnswer, Health, ModelInfo } from '@shared/types';
import { capture, eachMessage, endTree, findProgram, start } from '../programs';
import { anthropic } from './anthropic';
import {
  ALLOW_ONCE,
  type Ask,
  asTranscript,
  type Connector,
  DENY,
  type Job,
  type JobResult,
  type Link,
  oneLine,
  Trouble,
} from './connector';
import { serviceTrouble } from './http';

/*
 * Drives the owner's own, unmodified Claude Code through its documented headless mode.
 * The sign-in stays inside Claude Code: Brahma starts the program and talks to it in JSON lines.
 * With an API key, the key goes in through the environment, as Claude Code's documentation describes.
 */

type Json = Record<string, unknown>;

interface Permission {
  subtype: string;
  tool_name: string;
  display_name?: string;
  description?: string;
  input: Json;
  permission_suggestions?: Json[];
}

const READ_TOOLS = 'Read,Grep,Glob,WebSearch,WebFetch,Agent,Skill,AskUserQuestion';

async function claudeProgram(link: Link): Promise<string> {
  const program = await findProgram(link.connection.command || link.option.command || 'claude');
  if (!program) {
    throw new Trouble({
      title: 'Claude Code isn’t installed on this PC',
      fix: 'Open the connection panel for the two steps that set it up.',
      action: 'connect',
    });
  }
  return program;
}

const surroundings = ({ key }: Link) => (key ? { env: { ...process.env, ANTHROPIC_API_KEY: key } } : undefined);

/** What a tool call looks like to someone who doesn't write code. */
function describe(tool: string, input: Json): { kind: ActivityKind; label: string; detail?: string } {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  const file = path.basename(text('file_path') || text('notebook_path'));
  switch (tool) {
    case 'Read':
      return { kind: 'read', label: `Reading ${file}`, detail: text('file_path') };
    case 'Grep':
    case 'Glob':
      return { kind: 'read', label: `Searching files for ${oneLine(text('pattern'), 48)}` };
    case 'Write':
      return { kind: 'edit', label: `Writing ${file}`, detail: text('file_path') };
    case 'Edit':
    case 'NotebookEdit':
      return { kind: 'edit', label: `Editing ${file}`, detail: text('file_path') };
    case 'Bash':
    case 'PowerShell':
      return { kind: 'run', label: oneLine(text('description') || 'Running a command', 80), detail: text('command') };
    case 'WebSearch':
      return { kind: 'web', label: `Searching the web for ${oneLine(text('query'), 60)}` };
    case 'WebFetch':
      return { kind: 'web', label: `Reading ${oneLine(text('url').replace(/^https?:\/\//, ''), 60)}` };
    case 'Agent':
    case 'Task':
      return {
        kind: 'team',
        label: `${teamName(text('subagent_type'))}: ${oneLine(text('description'), 70)}`,
        detail: text('prompt'),
      };
    case 'Skill':
      return { kind: 'skill', label: `Using the skill ${text('skill').replace(/^brahma:/, '')}` };
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return { kind: 'plan', label: 'Updating its plan' };
    default:
      return { kind: 'tool', label: tool.replace(/^mcp__/, '').replaceAll('_', ' ') };
  }
}

function teamName(type: string): string {
  const name = type.replace(/^brahma:/, '').replaceAll('-', ' ');
  return name ? name[0]!.toUpperCase() + name.slice(1) : 'Helper';
}

function asAsk(request: Permission, name: string): Ask {
  if (request.tool_name === 'AskUserQuestion') {
    const questions = (request.input.questions as Json[] | undefined) ?? [];
    return {
      title: `${name} has a question`,
      options: [],
      questions: questions.map(
        (q): AgentQuestion => ({
          question: String(q.question),
          header: String(q.header ?? ''),
          options: (q.options as AgentQuestion['options'] | undefined) ?? [],
          multiple: q.multiSelect === true,
        }),
      ),
    };
  }
  const { label, detail } = describe(request.tool_name, request.input);
  const wants: Record<string, string> = {
    Write: 'wants to write a file',
    Edit: 'wants to change a file',
    NotebookEdit: 'wants to change a file',
    Bash: 'wants to run a command',
    PowerShell: 'wants to run a command',
    WebFetch: 'wants to open a page',
    WebSearch: 'wants to search the web',
  };
  const always = request.permission_suggestions?.length
    ? [{ id: 'always', label: 'Allow for this conversation', tone: 'always' as const }]
    : [];
  const file = request.input.file_path ?? request.input.notebook_path;
  return {
    title: `${name} ${wants[request.tool_name] ?? `wants to use ${request.display_name ?? request.tool_name}`}`,
    ...(typeof file === 'string' ? { file } : { detail: detail || label }),
    options: [ALLOW_ONCE, ...always, DENY],
  };
}

function asReply(request: Permission, answer: ApprovalAnswer): Json {
  if (request.tool_name === 'AskUserQuestion' && answer.answers) {
    return { behavior: 'allow', updatedInput: { ...request.input, answers: answer.answers } };
  }
  if (answer.optionId === 'allow') return { behavior: 'allow', updatedInput: request.input };
  if (answer.optionId === 'always') {
    return { behavior: 'allow', updatedInput: request.input, updatedPermissions: request.permission_suggestions };
  }
  return { behavior: 'deny', message: 'The owner said no to this. Carry on without it, or explain what you need.' };
}

/** Turns Claude Code's error text into something its owner can act on. */
function explain(text: string, { key, name }: Link): Trouble {
  const refused = /log ?in|authenticat|oauth|api key/i.test(text);
  const limited = /usage limit|rate.?limit|limit reached|429/i.test(text);
  if (key && (refused || limited || /credit/i.test(text))) return serviceTrouble(refused ? 401 : limited ? 429 : 402, text, name);
  if (refused) {
    return new Trouble({
      title: 'Claude Code is signed out',
      fix: 'Open a terminal, run “claude auth login”, then try again.',
      action: 'connect',
    });
  }
  if (limited) {
    return new Trouble({
      title: 'Your Claude plan has reached its limit for now',
      fix: oneLine(text, 200),
      action: 'retry',
    });
  }
  return new Trouble({ title: 'Claude Code stopped with an error', fix: oneLine(text, 300), action: 'retry' });
}

async function arguments_(job: Job, link: Link, scratch: string): Promise<string[]> {
  const promptFile = path.join(scratch, 'instructions.md');
  await writeFile(promptFile, job.system);
  const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose'];
  args.push('--include-partial-messages');
  if (link.connection.model) args.push('--model', link.connection.model);
  if (job.thinkOnly) {
    args.push('--system-prompt-file', promptFile, '--tools', '', '--strict-mcp-config');
    args.push('--setting-sources', '', '--no-session-persistence');
    return args;
  }
  args.push('--append-system-prompt-file', promptFile, '--permission-prompt-tool', 'stdio');
  args.push('--setting-sources', job.inProject ? 'user,project,local' : 'user');
  args.push('--permission-mode', job.access === 'edit' ? 'acceptEdits' : 'manual');
  if (job.access === 'read') args.push('--tools', READ_TOOLS);
  if (job.pluginFolder) args.push('--plugin-dir', job.pluginFolder);
  for (const folder of job.reads) args.push('--add-dir', folder);
  if (job.session) args.push('--resume', job.session);
  return args;
}

async function run(link: Link, job: Job): Promise<JobResult> {
  const program = await claudeProgram(link);
  const scratch = await mkdtemp(path.join(tmpdir(), 'brahma-'));
  try {
    const args = await arguments_(job, link, scratch);
    return await converse(program, args, link, job);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function converse(program: string, args: string[], link: Link, job: Job): Promise<JobResult> {
  return new Promise((resolve, reject) => {
    const child = start(program, args, { cwd: job.folder, stdio: ['pipe', 'pipe', 'pipe'], ...surroundings(link) });
    const send = (message: Json) => child.stdin?.write(`${JSON.stringify(message)}\n`);
    const tools = new Map<string, ReturnType<typeof describe>>();
    let needsGap = false;
    let complaints = '';
    let settled = false;

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      job.signal.removeEventListener('abort', stop);
      finish();
    };
    const stop = () => {
      send({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } });
      setTimeout(() => endTree(child), 1500).unref();
      settle(() => reject(job.signal.reason));
    };
    if (job.signal.aborted) return stop();
    job.signal.addEventListener('abort', stop, { once: true });

    const onStream = (event: Json) => {
      if (event.type === 'content_block_start' && (event.content_block as Json).type === 'text') {
        if (needsGap) job.on({ type: 'text', text: '\n\n' });
        needsGap = true;
      }
      const delta = event.delta as Json | undefined;
      if (event.type === 'content_block_delta' && delta?.type === 'text_delta') {
        job.on({ type: 'text', text: String(delta.text) });
      }
    };

    const onAssistant = (message: Json) => {
      for (const block of (message.content as Json[] | undefined) ?? []) {
        if (block.type !== 'tool_use') continue;
        const shown = describe(String(block.name), (block.input as Json | undefined) ?? {});
        tools.set(String(block.id), shown);
        job.on({ type: 'activity', activity: { id: String(block.id), ...shown, state: 'running' } });
      }
    };

    const onUser = (message: Json) => {
      if (!Array.isArray(message.content)) return;
      for (const block of message.content as Json[]) {
        const shown = tools.get(String(block.tool_use_id));
        if (block.type !== 'tool_result' || !shown) continue;
        const state = block.is_error ? 'failed' : 'done';
        job.on({ type: 'activity', activity: { id: String(block.tool_use_id), ...shown, state } });
      }
    };

    const onPermission = async (id: string, request: Permission) => {
      const answer = await job.ask(asAsk(request, link.name));
      const response = { subtype: 'success', request_id: id, response: asReply(request, answer) };
      send({ type: 'control_response', response });
    };

    const onResult = (result: Json) => {
      child.stdin?.end();
      const text = typeof result.result === 'string' ? result.result : '';
      if (result.is_error || result.subtype !== 'success') {
        const errors = (result.errors as string[] | undefined)?.join(' ');
        return settle(() => reject(explain(text || errors || String(result.subtype), link)));
      }
      const usage = result.usage as Record<string, number> | undefined;
      const input =
        (usage?.input_tokens ?? 0) +
        (usage?.cache_read_input_tokens ?? 0) +
        (usage?.cache_creation_input_tokens ?? 0);
      settle(() => resolve({ report: text, usage: { input, output: usage?.output_tokens ?? 0 } }));
    };

    eachMessage<Json>(child.stdout!, (message) => {
      const fromHelper = Boolean(message.parent_tool_use_id);
      if (message.type === 'system' && message.subtype === 'init') {
        job.on({ type: 'session', id: String(message.session_id) });
        job.on({ type: 'model', model: String(message.model) });
      } else if (message.type === 'stream_event' && !fromHelper) onStream(message.event as Json);
      else if (message.type === 'assistant') onAssistant(message.message as Json);
      else if (message.type === 'user') onUser(message.message as Json);
      else if (message.type === 'control_request') {
        const request = message.request as Permission;
        if (request.subtype === 'can_use_tool') void onPermission(String(message.request_id), request);
      } else if (message.type === 'result') onResult(message);
    });
    child.stderr?.on('data', (data) => (complaints = (complaints + data).slice(-2000)));
    child.stdin?.on('error', () => undefined); // The program closed first. The exit handler explains why.
    child.on('error', (error) => settle(() => reject(explain(error.message, link))));
    child.on('close', (code) =>
      settle(() => reject(explain(complaints || `It closed without an answer (code ${code}).`, link))),
    );

    const said = job.session ? job.turns.at(-1)!.text : asTranscript(job.turns, link.name);
    // A slash at the very start would make the program run one of its own commands instead of answering.
    send({ type: 'user', message: { role: 'user', content: said.replace(/^\//, ' /') }, parent_tool_use_id: null });
  });
}

async function check(link: Link): Promise<Health> {
  const program = await findProgram(link.connection.command || link.option.command || 'claude');
  if (!program) return { state: 'missing', detail: 'Claude Code isn’t installed on this PC.' };
  if (link.option.keyUrl) return anthropic.check(link);
  const { out } = await capture(program, ['auth', 'status']);
  let status: { loggedIn?: boolean; authMethod?: string };
  try {
    status = JSON.parse(out) as typeof status;
  } catch {
    return { state: 'signed-out', detail: 'This Claude Code is too old to connect. Update it with “claude update”.' };
  }
  if (!status.loggedIn) return { state: 'signed-out', detail: 'Claude Code is installed but signed out.' };
  return status.authMethod?.startsWith('api_key')
    ? { state: 'ready', detail: 'Ready. Claude Code is using an API key, billed per use.', billing: 'per-use' }
    : { state: 'ready', detail: 'Ready. Uses your own Claude sign-in and its plan limits.', billing: 'plan' };
}

/** Claude Code knows which models its owner can use, so it is asked instead of guessing. */
async function models(link: Link): Promise<ModelInfo[]> {
  const program = await claudeProgram(link);
  const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose'];
  const child = start(program, [...args, '--tools', '', '--setting-sources', ''], {
    cwd: tmpdir(),
    stdio: ['pipe', 'pipe', 'ignore'],
    ...surroundings(link),
  });
  const timer = setTimeout(() => endTree(child), 15_000);
  return new Promise((resolve, reject) => {
    eachMessage<{ type: string; response?: { response?: { models?: Json[] } } }>(child.stdout!, (message) => {
      if (message.type !== 'control_response') return;
      const list = message.response?.response?.models ?? [];
      resolve(
        list.map((model) => ({
          id: model.value === 'default' ? '' : String(model.value),
          label: String(model.displayName),
          note: String(model.description ?? '').split(' · $')[0],
        })),
      );
      child.stdin?.end();
    });
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      resolve([]);
    });
    child.stdin?.write(
      `${JSON.stringify({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'initialize' } })}\n`,
    );
  });
}

export const claudeCode: Connector = { check, models, run };

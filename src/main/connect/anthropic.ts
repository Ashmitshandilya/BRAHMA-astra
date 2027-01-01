import Anthropic from '@anthropic-ai/sdk';
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { randomUUID } from 'node:crypto';
import type { Health, ModelInfo, TeamMember, Usage } from '@shared/types';
import { type Connector, type Job, type JobResult, type Link, oneLine, Trouble } from './connector';
import { currentFetch, serviceTrouble } from './http';
import { Workshop } from './workshop';

/* Claude through an API key, with file tools and a team of sub-agents that Brahma runs itself. */

type Params = Parameters<Anthropic['beta']['messages']['toolRunner']>[0];
type Tools = NonNullable<Params['tools']>;

const MAX_TOKENS = 32_000;
const MAX_TURNS = 40;

function client(link: Link): Anthropic {
  if (!link.key) {
    throw new Trouble({ title: `${link.name} needs an API key`, fix: 'Add one in the connection panel.', action: 'connect' });
  }
  return new Anthropic({
    apiKey: link.key,
    fetch: currentFetch(),
    ...(link.connection.baseUrl && { baseURL: link.connection.baseUrl }),
  });
}

function explain(error: unknown, name: string): unknown {
  if (error instanceof Anthropic.APIConnectionError) {
    return new Trouble({ title: `${name} can’t be reached`, fix: 'Check that this PC is online, then try again.', action: 'retry' });
  }
  if (error instanceof Anthropic.APIError) return serviceTrouble(error.status, oneLine(error.message, 300), name);
  return error;
}

async function models(link: Link): Promise<ModelInfo[]> {
  const list: ModelInfo[] = [];
  try {
    for await (const model of client(link).models.list()) {
      if (model.lifecycle !== 'retired') list.push({ id: model.id, label: model.display_name });
    }
  } catch (error) {
    throw explain(error, link.name);
  }
  return list;
}

/** Newest first in the list, so this lands on the newest model of the line made for hard work. */
async function usualModel(link: Link): Promise<string> {
  const list = await models(link);
  const choice = list.find((model) => model.id.includes('opus')) ?? list[0];
  if (!choice) throw new Trouble({ title: 'This key has no models', fix: 'Check the key’s workspace.', action: 'connect' });
  return choice.id;
}

async function check(link: Link): Promise<Health> {
  if (!link.key) return { state: 'needs-key', detail: 'Add a key to connect.' };
  try {
    const count = (await models(link)).length;
    return { state: 'ready', detail: `Ready. ${count} models available.`, billing: 'per-use' };
  } catch (error) {
    const problem = error instanceof Trouble ? error.problem : undefined;
    const state = problem?.action === 'connect' ? 'needs-key' : 'unreachable';
    return { state, detail: problem ? `${problem.title}. ${problem.fix}` : String(error) };
  }
}

/** Runs one Claude until it has nothing left to do. Used for the lead and for each sub-agent. */
async function work(
  api: Anthropic,
  params: { model: string; system: string; messages: Params['messages']; tools: Tools },
  signal: AbortSignal,
  onText: (text: string) => void,
): Promise<{ text: string; usage: Usage }> {
  const usage: Usage = { input: 0, output: 0 };
  let text = '';
  const attempt = async (fallbacks: boolean) => {
    const runner = api.beta.messages.toolRunner(
      {
        ...params,
        max_tokens: MAX_TOKENS,
        max_iterations: MAX_TURNS,
        stream: true,
        cache_control: { type: 'ephemeral' },
        // If a safety check declines by mistake, the service may answer with another model instead.
        ...(fallbacks && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
      },
      { signal },
    );
    for await (const stream of runner) {
      let begun = false;
      for await (const event of stream) {
        if (event.type !== 'content_block_delta' || event.delta.type !== 'text_delta') continue;
        if (!begun && text) onText('\n\n');
        begun = true;
        onText(event.delta.text);
      }
      const message = await stream.finalMessage();
      usage.input +=
        message.usage.input_tokens +
        (message.usage.cache_read_input_tokens ?? 0) +
        (message.usage.cache_creation_input_tokens ?? 0);
      usage.output += message.usage.output_tokens;
      const said = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
      if (said.trim()) text = said;
      if (message.stop_reason === 'refusal') {
        throw new Trouble({ title: 'Claude declined this request', fix: 'Say it another way, or give the step to someone else.' });
      }
      if (message.stop_reason === 'max_tokens' && message.content.some((block) => block.type === 'tool_use')) {
        throw new Trouble({ title: 'The answer got too long', fix: 'Ask for it in smaller parts.', action: 'retry' });
      }
    }
  };
  try {
    await attempt(true);
  } catch (error) {
    const unsupported = error instanceof Anthropic.BadRequestError && /fallback/i.test(error.message);
    if (!unsupported) throw error;
    await attempt(false);
  }
  return { text, usage };
}

function fileTools(job: Job, name: string, mayWrite: boolean): Tools {
  const workshop = new Workshop(job, name);
  const shown = async (kind: 'read' | 'edit', label: string, act: () => Promise<string>) => {
    const activity = { id: randomUUID(), kind, label };
    job.on({ type: 'activity', activity: { ...activity, state: 'running' } });
    try {
      const result = await act();
      job.on({ type: 'activity', activity: { ...activity, state: 'done' } });
      return result;
    } catch (error) {
      job.on({ type: 'activity', activity: { ...activity, state: 'failed' } });
      return `Error: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
  const tools: Tools = [
    betaTool({
      name: 'list_files',
      description: 'Lists the files in the working folder.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: () => shown('read', 'Looking through the folder', () => workshop.list()),
    }),
    betaTool({
      name: 'read_file',
      description: 'Reads a text file from the working folder.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Path relative to the working folder' } },
        required: ['path'],
        additionalProperties: false,
      },
      run: ({ path }) => shown('read', `Reading ${path}`, () => workshop.read(String(path))),
    }),
  ];
  if (!mayWrite) return tools;
  return [
    ...tools,
    betaTool({
      name: 'write_file',
      description: 'Creates or replaces a text file in the working folder. Use it for every deliverable.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the working folder' },
          content: { type: 'string', description: 'The whole file' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
      run: ({ path, content }) =>
        typeof path === 'string' && typeof content === 'string'
          ? shown('edit', `Writing ${path}`, () => workshop.write(path, content))
          : 'Error: both path and content are required.',
    }),
  ];
}

function teamTool(api: Anthropic, model: string, job: Job, name: string, usage: Usage): Tools {
  if (job.team.length === 0) return [];
  const names = job.team.map((member) => member.name);
  const roster = job.team.map((member) => `${member.name}: ${member.does}`).join('\n');
  return [
    betaTool({
      name: 'delegate',
      description: `Gives a self-contained piece of work to a member of your team and returns their report. They start fresh and see only the brief.\n${roster}`,
      inputSchema: {
        type: 'object',
        properties: {
          to: { type: 'string', enum: names },
          task: { type: 'string', description: 'A few words for the progress list' },
          brief: { type: 'string', description: 'Everything they need to know, including what to report back' },
        },
        required: ['to', 'task', 'brief'],
        additionalProperties: false,
      },
      run: async ({ to, task, brief }) => {
        const member = job.team.find((candidate: TeamMember) => candidate.name === to);
        if (!member || !brief) return 'Error: name a team member and write a brief.';
        const activity = { id: randomUUID(), kind: 'team' as const, label: `${member.name}: ${oneLine(String(task), 70)}`, detail: brief };
        job.on({ type: 'activity', activity: { ...activity, state: 'running' } });
        const result = await work(
          api,
          {
            model,
            system: member.instructions,
            messages: [{ role: 'user', content: brief }],
            tools: fileTools(job, `${name}’s ${member.name}`, !member.readOnly && job.access !== 'read'),
          },
          job.signal,
          () => undefined,
        );
        usage.input += result.usage.input;
        usage.output += result.usage.output;
        job.on({ type: 'activity', activity: { ...activity, state: 'done' } });
        return result.text || 'They finished without a report.';
      },
    }),
  ];
}

async function run(link: Link, job: Job): Promise<JobResult> {
  const api = client(link);
  const model = link.connection.model || (await usualModel(link));
  job.on({ type: 'model', model });
  const teamUsage: Usage = { input: 0, output: 0 };
  const tools = job.thinkOnly
    ? []
    : [...fileTools(job, link.name, job.access !== 'read'), ...teamTool(api, model, job, link.name, teamUsage)];
  try {
    const { text, usage } = await work(
      api,
      { model, system: job.system, messages: job.turns.map((turn) => ({ role: turn.role, content: turn.text })), tools },
      job.signal,
      (delta) => job.on({ type: 'text', text: delta }),
    );
    return { report: text, usage: { input: usage.input + teamUsage.input, output: usage.output + teamUsage.output } };
  } catch (error) {
    if (job.signal.aborted) throw job.signal.reason;
    throw explain(error, link.name);
  }
}

export const anthropic: Connector = { check, models, run };

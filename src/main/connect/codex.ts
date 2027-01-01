import path from 'node:path';
import type { Activity, Health } from '@shared/types';
import { capture, eachMessage, endTree, findProgram, start } from '../programs';
import { asTranscript, type Connector, type Job, type JobResult, type Link, oneLine, Trouble } from './connector';

/* ChatGPT through the owner's own Codex command, in its non-interactive mode. */

interface Item {
  id: string;
  type: string;
  text?: string;
  command?: string;
  exit_code?: number;
  status?: string;
  query?: string;
  message?: string;
  tool?: string;
  changes?: { path: string; kind: string }[];
}

interface Event {
  type: string;
  thread_id?: string;
  item?: Item;
  usage?: { input_tokens: number; output_tokens: number };
  error?: { message?: string };
  message?: string;
}

function program(link: Link): Promise<string | undefined> {
  return findProgram(link.connection.command || link.option.command || 'codex');
}

function describe(item: Item): Omit<Activity, 'at' | 'state' | 'id'> | undefined {
  switch (item.type) {
    case 'command_execution':
      return { kind: 'run', label: 'Running a command', detail: item.command };
    case 'file_change': {
      const files = (item.changes ?? []).map((change) => path.basename(change.path));
      return { kind: 'edit', label: `Changing ${oneLine(files.join(', '), 70)}` };
    }
    case 'web_search':
      return { kind: 'web', label: `Searching the web for ${oneLine(item.query ?? '', 60)}` };
    case 'todo_list':
      return { kind: 'plan', label: 'Updating its plan' };
    case 'mcp_tool_call':
    case 'tool_call':
      return { kind: 'tool', label: item.tool ?? 'Using a tool' };
    case 'collab_tool_call':
      return { kind: 'team', label: 'Working with a helper' };
    default:
      return undefined;
  }
}

function explain(text: string): Trouble {
  if (/log ?in|unauthorized|401|auth/i.test(text)) {
    return new Trouble({ title: 'Codex is signed out', fix: 'Open a terminal, run “codex login”, then try again.', action: 'connect' });
  }
  return new Trouble({ title: 'Codex stopped with an error', fix: oneLine(text, 300), action: 'retry' });
}

async function run(link: Link, job: Job): Promise<JobResult> {
  const found = await program(link);
  if (!found) {
    throw new Trouble({
      title: 'Codex isn’t installed on this PC',
      fix: 'Open the connection panel for the two steps that set it up.',
      action: 'connect',
    });
  }
  const reading = job.thinkOnly || job.access === 'read';
  const args = ['exec', '--json', '--skip-git-repo-check', '-C', job.folder];
  args.push('--sandbox', reading ? 'read-only' : 'workspace-write');
  if (job.thinkOnly) args.push('--ephemeral');
  if (link.connection.model) args.push('-m', link.connection.model);
  for (const folder of job.reads) args.push('--add-dir', folder);
  if (job.session) args.push('resume', job.session);
  args.push('-');
  const said = job.session ? job.turns.at(-1)!.text : asTranscript(job.turns, link.name);
  const prompt = `${job.system}\n\n---\n\n${said}`;

  return new Promise((resolve, reject) => {
    const child = start(found, args, { cwd: job.folder, stdio: ['pipe', 'pipe', 'pipe'] });
    let report = '';
    let usage: JobResult['usage'];
    let complaints = '';
    let failure: string | undefined;
    const stop = () => {
      endTree(child);
      reject(job.signal.reason);
    };
    if (job.signal.aborted) return stop();
    job.signal.addEventListener('abort', stop, { once: true });

    eachMessage<Event>(child.stdout!, (event) => {
      if (event.type === 'thread.started') job.on({ type: 'session', id: event.thread_id! });
      if (event.type === 'turn.failed') failure = event.error?.message;
      if (event.type === 'error') failure = event.message;
      if (event.type === 'turn.completed' && event.usage) {
        usage = { input: event.usage.input_tokens, output: event.usage.output_tokens };
      }
      const item = event.item;
      if (!item) return;
      if (item.type === 'agent_message' && event.type === 'item.completed' && item.text) {
        job.on({ type: 'text', text: report ? `\n\n${item.text}` : item.text });
        report = item.text;
      }
      const shown = describe(item);
      if (!shown) return;
      const failed = item.status === 'failed' || (item.exit_code ?? 0) !== 0;
      const state = event.type !== 'item.completed' ? 'running' : failed ? 'failed' : 'done';
      job.on({ type: 'activity', activity: { id: item.id, ...shown, state } });
    });
    child.stderr?.on('data', (data) => (complaints = (complaints + data).slice(-2000)));
    child.stdin?.on('error', () => undefined); // Codex closed first. The exit handler explains why.
    child.on('error', (error) => reject(explain(error.message)));
    child.on('close', (code) => {
      job.signal.removeEventListener('abort', stop);
      if (report && !failure) resolve({ report, usage });
      else reject(explain(failure || complaints || `It closed without an answer (code ${code}).`));
    });
    child.stdin?.end(prompt);
  });
}

async function check(link: Link): Promise<Health> {
  const found = await program(link);
  if (!found) return { state: 'missing', detail: 'Codex isn’t installed on this PC.' };
  const { code } = await capture(found, ['login', 'status']);
  return code === 0
    ? { state: 'ready', detail: 'Ready. Uses your own ChatGPT sign-in and its plan limits.', billing: 'plan' }
    : { state: 'signed-out', detail: 'Codex is installed but signed out.' };
}

/** Codex has no command that lists models, so it uses the one chosen in its own settings unless a name is typed. */
const models: Connector['models'] = async () => [];

export const codex: Connector = { check, models, run };

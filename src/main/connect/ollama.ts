import type { Health, ModelInfo } from '@shared/types';
import { type Connector, type Job, type JobResult, type Link, Trouble } from './connector';
import { lines, request } from './http';

/* Open models on the owner's own hardware. */

interface Chunk {
  message?: { content?: string };
  done?: boolean;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

function base(link: Link): string {
  const typed = (link.connection.baseUrl || link.option.baseUrl || '').trim().replace(/\/+$/, '');
  const url = /^https?:\/\//.test(typed) ? typed : `http://${typed}`;
  return new URL(url).port || url.startsWith('https') ? url : `${url}:11434`;
}

async function models(link: Link): Promise<ModelInfo[]> {
  const response = await request(`${base(link)}/api/tags`, {}, link.name);
  const { models: list } = (await response.json()) as {
    models: { name: string; size: number; details?: { parameter_size?: string } }[];
  };
  return list
    .filter((model) => !/embed/i.test(model.name))
    .map((model) => ({
      id: model.name,
      label: model.name.replace(/:latest$/, ''),
      note: [model.details?.parameter_size, `${(model.size / 1e9).toFixed(1)} GB`].filter(Boolean).join(', '),
    }));
}

async function check(link: Link): Promise<Health> {
  try {
    const count = (await models(link)).length;
    return count
      ? { state: 'ready', detail: `Ready. ${count} ${count === 1 ? 'model' : 'models'} on that machine.`, billing: 'free' }
      : { state: 'unreachable', detail: 'Ollama is running but has no models. Download one, for example with “ollama pull gemma4”.' };
  } catch (error) {
    return { state: 'unreachable', detail: error instanceof Trouble ? error.problem.fix : 'That address doesn’t look right.' };
  }
}

/** Ollama forgets anything past its context window, so ask for one that fits the conversation. */
function contextFor(job: Job): number {
  const characters = job.system.length + job.turns.reduce((sum, turn) => sum + turn.text.length, 0);
  const needed = characters / 3 + 4096;
  return [8192, 16_384, 32_768].find((size) => size >= needed) ?? 65_536;
}

async function run(link: Link, job: Job): Promise<JobResult> {
  const model = link.connection.model || (await models(link))[0]?.id;
  if (!model) {
    throw new Trouble({ title: 'Ollama has no models yet', fix: 'Download one, for example with “ollama pull gemma4”.', action: 'connect' });
  }
  const body = {
    model,
    stream: true,
    keep_alive: '30m',
    options: { num_ctx: contextFor(job) },
    messages: [
      { role: 'system', content: job.system },
      ...job.turns.map((turn) => ({ role: turn.role, content: turn.text })),
    ],
  };
  const response = await request(
    `${base(link)}/api/chat`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: job.signal },
    link.name,
  );
  job.on({ type: 'model', model });
  let report = '';
  let usage: JobResult['usage'];
  for await (const line of lines(response)) {
    const chunk = JSON.parse(line) as Chunk;
    if (chunk.error) throw new Trouble({ title: `${link.name} stopped early`, fix: chunk.error, action: 'retry' });
    if (chunk.done) usage = { input: chunk.prompt_eval_count ?? 0, output: chunk.eval_count ?? 0 };
    const text = chunk.message?.content;
    if (!text) continue;
    report += text;
    job.on({ type: 'text', text });
  }
  return { report, usage };
}

export const ollama: Connector = { check, models, run };

import type { Health, ModelInfo } from '@shared/types';
import { type Connector, type Job, type JobResult, type Link, Trouble } from './connector';
import { request, serverEvents } from './http';

/* Any service that speaks OpenAI's chat format: OpenAI, Meta, Google, DeepSeek, xAI, LM Studio and many more. */

interface Chunk {
  model?: string;
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: { prompt_tokens: number; completion_tokens: number } | null;
  error?: { message?: string };
}

const NOT_FOR_CHAT =
  /embed|tts|whisper|transcri|audio|realtime|\blive\b|image|dall|video|sora|veo|lyria|moderation|rerank|guard|instruct|research|robotics/i;

function base(link: Link): string {
  const url = (link.connection.baseUrl || link.option.baseUrl || '').replace(/\/+$/, '');
  if (!url) {
    throw new Trouble({ title: `${link.name} has no address yet`, fix: 'Add it in the connection panel.', action: 'connect' });
  }
  return url;
}

function headers(link: Link): Record<string, string> {
  return { 'content-type': 'application/json', ...(link.key && { authorization: `Bearer ${link.key}` }) };
}

async function models(link: Link): Promise<ModelInfo[]> {
  const response = await request(`${base(link)}/models`, { headers: headers(link) }, link.name);
  const { data } = (await response.json()) as { data: { id: string; created?: number }[] };
  return data
    .filter((model) => !NOT_FOR_CHAT.test(model.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((model) => model.id.replace(/^models\//, ''))
    .map((id) => ({ id, label: id }));
}

/** The provider's everyday model. If this key doesn't have it, or it was retired, the newest one. */
async function usualModel(link: Link): Promise<string> {
  const list = await models(link);
  const choice = list.find(({ id }) => id === link.option.model) ?? list[0];
  if (!choice) throw new Trouble({ title: `${link.name} offers no models`, fix: 'Check the address and key.', action: 'connect' });
  return choice.id;
}

async function check(link: Link): Promise<Health> {
  if (!link.key && link.option.keyUrl) return { state: 'needs-key', detail: 'Add a key to connect.' };
  try {
    const count = (await models(link)).length;
    return { state: 'ready', detail: `Ready. ${count} models available.`, billing: link.option.billing };
  } catch (error) {
    const problem = error instanceof Trouble ? error.problem : undefined;
    const state = problem?.action === 'connect' ? 'needs-key' : 'unreachable';
    return { state, detail: problem ? `${problem.title}. ${problem.fix}` : String(error) };
  }
}

async function run(link: Link, job: Job): Promise<JobResult> {
  const model = link.connection.model || (await usualModel(link));
  const body = {
    model,
    stream: true,
    stream_options: { include_usage: true },
    messages: [
      { role: 'system', content: job.system },
      ...job.turns.map((turn) => ({ role: turn.role, content: turn.text })),
    ],
  };
  const response = await request(
    `${base(link)}/chat/completions`,
    { method: 'POST', headers: headers(link), body: JSON.stringify(body), signal: job.signal },
    link.name,
  );
  let report = '';
  let usage: JobResult['usage'];
  job.on({ type: 'model', model });
  for await (const data of serverEvents(response)) {
    if (data === '[DONE]') break;
    const chunk = JSON.parse(data) as Chunk;
    if (chunk.error) throw new Trouble({ title: `${link.name} stopped early`, fix: chunk.error.message ?? '', action: 'retry' });
    if (chunk.usage) usage = { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens };
    const text = chunk.choices?.[0]?.delta?.content;
    if (!text) continue;
    report += text;
    job.on({ type: 'text', text });
  }
  return { report, usage };
}

export const openai: Connector = { check, models, run };

import { readFile, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { anthropic } from '../src/main/connect/anthropic';
import { ollama } from '../src/main/connect/ollama';
import { openai } from '../src/main/connect/openai';
import { job, link } from './helpers/job';
import { place } from './helpers/place';
import { read, Service } from './helpers/service';

const open: { close(): void }[] = [];
afterEach(() => {
  for (const server of open.splice(0)) server.close();
});

async function serve(handle: (url: string, body: Record<string, unknown>) => { status?: number; type?: string; text: string }) {
  const server: Server = createServer(async (request, response) => {
    const body = await read(request);
    const { status = 200, type = 'application/json', text } = handle(request.url!, body ? JSON.parse(body) : {});
    response.writeHead(status, { 'content-type': type });
    response.end(text);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  open.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('a service that speaks the OpenAI format', () => {
  const start = async (reply: ConstructorParameters<typeof Service>[0]) => {
    const service = new Service(reply);
    open.push(service);
    return { service, baseUrl: await service.open() };
  };

  it('streams an answer, with the newest chat model unless one was chosen', async () => {
    const { service, baseUrl } = await start(() => 'Hello there, Raven.');
    const { job: work, text } = await job();
    await expect(openai.run(link('openai', { baseUrl }, 'k'), work)).resolves.toEqual({ report: 'Hello there, Raven.', usage: { input: 11, output: 7 } });
    expect(text()).toBe('Hello there, Raven.');
    expect(service.asks[0]!.model).toBe('new');
    await openai.run(link('openai', { baseUrl, model: 'mine' }, 'k'), work);
    expect(service.asks[1]!.model).toBe('mine');
  });

  it('prefers the provider’s everyday model, as long as the key has it', async () => {
    const { service, baseUrl } = await start(() => 'Yes.');
    const { job: work } = await job();
    const usual = (model: string) => {
      const way = link('openai', { baseUrl }, 'k');
      return openai.run({ ...way, option: { ...way.option, model } }, work);
    };
    await usual('old');
    await usual('retired');
    expect(service.asks.map(({ model }) => model)).toEqual(['old', 'new']);
  });

  it('knows Google’s models by their short names', async () => {
    const list = { data: [{ id: 'models/gemini-flash-latest' }, { id: 'models/gemini-live' }, { id: 'models/veo-4' }] };
    const baseUrl = await serve(() => ({ text: JSON.stringify(list) }));
    expect(await openai.models(link('openai', { baseUrl }, 'k'))).toEqual([{ id: 'gemini-flash-latest', label: 'gemini-flash-latest' }]);
  });

  it.each([
    [401, 'bad', 'didn’t accept the key', 'connect'],
    [400, 'Incorrect API key provided.', 'didn’t accept the key', 'connect'],
    [402, 'pay', 'no credit left', 'connect'],
    [403, 'Your team doesn’t have any credits yet.', 'no credit left', 'connect'],
    [429, 'You exceeded your current quota, please check your plan and billing details.', 'no credit left', 'connect'],
    [429, 'You exceeded your current quota, please check your plan and billing details. Please retry in 36.7s.', 'over its limit', 'retry'],
    [429, 'You exceeded your current quota: insufficient_quota', 'no credit left', 'connect'],
    [429, 'slow down', 'busy or over its limit', 'retry'],
    [500, 'oops', 'sent back an error', 'retry'],
  ])('explains error %i (%s) in plain words', async (status, message, title, action) => {
    const { baseUrl } = await start(() => ({ status, message }));
    const { job: work } = await job();
    await expect(openai.run(link('openai', { baseUrl }, 'k'), work)).rejects.toMatchObject({ problem: { title: expect.stringContaining(title), action } });
  });

  it('offers every model that can chat, and none that can’t', async () => {
    const ids = ['qwen3-8b-instruct', 'gpt-3.5-turbo-instruct', 'gpt-image-2', 'text-embedding-3-small', 'llama-guard-4'];
    const baseUrl = await serve(() => ({ text: JSON.stringify({ data: ids.map((id) => ({ id })) }) }));
    expect((await openai.models(link('openai', { baseUrl }, 'k'))).map(({ id }) => id)).toEqual(['qwen3-8b-instruct']);
    // An address typed without http:// works as well.
    expect((await openai.check(link('openai', { baseUrl: baseUrl.slice('http://'.length) }, 'k'))).detail).toBe('Ready. 1 model available.');
  });

  it.each([
    ['nothing of the kind', { status: 404, text: '404 page not found' }, 'doesn’t list its models'],
    ['something else', { text: '{"error":"Unexpected endpoint or method."}' }, 'doesn’t list its models'],
    ['a page', { type: 'text/html', text: '<html>' }, 'doesn’t list its models'],
    ['an empty list', { text: '{"data":[]}' }, 'no model to talk to'],
  ])('asks for the name of a model when there is %s where its list should be', async (_, answer, detail) => {
    const baseUrl = await serve(() => answer);
    expect(await openai.check(link('openai', { baseUrl }, 'k'))).toMatchObject({ state: 'unreachable', detail: expect.stringContaining(detail) });
    expect(await openai.check(link('openai', { baseUrl, model: 'sonar' }, 'k'))).toMatchObject({ state: 'ready', detail: 'Ready.' });
  });

  it('reads an error that comes as a list, the way Google sends it', async () => {
    const text = JSON.stringify([{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }]);
    const baseUrl = await serve(() => ({ status: 400, text }));
    expect(await openai.check(link('openai', { baseUrl }, 'k'))).toMatchObject({ state: 'needs-key' });
  });

  it('asks for a key before it tries', async () => {
    expect(await openai.check(link('openai', { baseUrl: 'http://127.0.0.1:1' }))).toMatchObject({ state: 'needs-key' });
  });

  it('says so when nothing answers', async () => {
    expect(await openai.check(link('openai', { baseUrl: 'http://127.0.0.1:1' }, 'k'))).toMatchObject({ state: 'unreachable' });
  });

  it('does not take half an answer for a whole one', async () => {
    const { baseUrl } = await start(() => ({ cutOff: 'The result is' }));
    const { job: work } = await job();
    await expect(openai.run(link('openai', { baseUrl }, 'k'), work)).rejects.toThrow();
  });
});

describe('Ollama', () => {
  const tags = JSON.stringify({ models: [{ name: 'nomic-embed-text', size: 1e9 }, { name: 'gemma4:latest', size: 9.6e9, details: { parameter_size: '12B' } }] });

  it('answers, asks for enough room, and leaves out models that cannot chat', async () => {
    const asked: Record<string, unknown>[] = [];
    const baseUrl = await serve((url, body) => {
      if (url === '/api/tags') return { text: tags };
      asked.push(body);
      const said = ['Namaste', ', Raven.'].map((content) => JSON.stringify({ message: { content } }));
      return { type: 'application/x-ndjson', text: `${said.join('\n')}\n${JSON.stringify({ done: true, prompt_eval_count: 5, eval_count: 3 })}\n` };
    });
    const { job: work } = await job({ turns: [{ role: 'user', text: 'x'.repeat(30_000) }] });
    await expect(ollama.run(link('ollama', { baseUrl }), work)).resolves.toEqual({ report: 'Namaste, Raven.', usage: { input: 5, output: 3 } });
    expect(asked[0]).toMatchObject({ model: 'gemma4:latest', options: { num_ctx: 16_384 } });
    expect(await ollama.models(link('ollama', { baseUrl }))).toEqual([{ id: 'gemma4:latest', label: 'gemma4', note: '12B, 9.6 GB' }]);
    // An address typed without http:// works as well.
    expect(await ollama.check(link('ollama', { baseUrl: baseUrl.slice('http://'.length) }))).toMatchObject({ state: 'ready' });
  });

  it('says when the address is wrong or there are no models', async () => {
    expect(await ollama.check(link('ollama', { baseUrl: '127.0.0.1:1' }))).toMatchObject({ state: 'unreachable' });
    const baseUrl = await serve(() => ({ text: '{"models": []}' }));
    expect((await ollama.check(link('ollama', { baseUrl }))).detail).toContain('no models');
  });
});

describe('Claude through an API key', () => {
  type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: object };

  const stream = (content: Block[], stop: string) => {
    const message = { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-test', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } };
    const events: object[] = [{ type: 'message_start', message }];
    content.forEach((block, index) => {
      const empty = block.type === 'text' ? { ...block, text: '' } : { ...block, input: {} };
      const delta = block.type === 'text' ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) };
      events.push({ type: 'content_block_start', index, content_block: empty }, { type: 'content_block_delta', index, delta }, { type: 'content_block_stop', index });
    });
    events.push({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }, { type: 'message_stop' });
    return { type: 'text/event-stream', text: events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join('') };
  };
  const list = { text: JSON.stringify({ data: [{ id: 'claude-haiku-9', display_name: 'Haiku', type: 'model' }, { id: 'claude-opus-9', display_name: 'Opus', type: 'model' }], has_more: false }) };

  /** Plays the given answers in order, and keeps what was asked. */
  const claude = async (...answers: ReturnType<typeof stream>[]) => {
    const asked: Record<string, any>[] = []; // eslint-disable-line
    const baseUrl = await serve((url, body) => {
      if (url.startsWith('/v1/models')) return list;
      asked.push(body);
      return answers[asked.length - 1] ?? stream([{ type: 'text', text: 'Done.' }], 'end_turn');
    });
    return { asked, to: link('anthropic', { baseUrl }, 'key') };
  };

  it('picks the newest Opus by itself and writes a file after asking once', async () => {
    const { asked, to } = await claude(
      stream([{ type: 'text', text: 'Writing it now.' }, { type: 'tool_use', id: 't1', name: 'write_file', input: { path: 'out/brief.md', content: '# Oak' } }], 'tool_use'),
      stream([{ type: 'text', text: 'The brief is in out/brief.md.' }], 'end_turn'),
    );
    const { job: work, asks, text, activity } = await job();
    const result = await anthropic.run(to, work);
    expect(result).toEqual({ report: 'The brief is in out/brief.md.', usage: { input: 20, output: 10 } });
    expect(asked[0]!.model).toBe('claude-opus-9');
    expect(text()).toBe('Writing it now.\n\nThe brief is in out/brief.md.');
    expect(asks.map((ask) => ask.title)).toEqual(['Agent wants to write a file']);
    expect(activity()).toEqual(['Writing out/brief.md [running]', 'Writing out/brief.md [done]']);
    expect(await readFile(path.join(work.folder, 'out/brief.md'), 'utf8')).toBe('# Oak');
  });

  it('accepts a no, and never leaves its folder', async () => {
    const outside = path.join(await place(), 'secret.txt');
    await writeFile(outside, 'secret');
    const { job: work, asks } = await job({}, { optionId: 'deny' });
    await symlink(path.dirname(outside), path.join(work.folder, 'way-out'));
    const { asked, to } = await claude(
      stream([{ type: 'tool_use', id: 't1', name: 'write_file', input: { path: 'a.md', content: 'x' } }], 'tool_use'),
      stream([{ type: 'tool_use', id: 't2', name: 'read_file', input: { path: '../../etc/passwd' } }], 'tool_use'),
      stream([{ type: 'tool_use', id: 't3', name: 'read_file', input: { path: 'way-out/secret.txt' } }], 'tool_use'),
    );
    await anthropic.run(to, work);
    expect(asks).toHaveLength(1);
    const results = asked.slice(1).map((body) => JSON.stringify(body.messages.at(-1)));
    expect(results[0]).toContain('The owner said no');
    expect(results[1]).toContain('outside the working folder');
    expect(results[2]).toContain('outside the working folder');
  });

  it('can read what was attached', async () => {
    const given = await place();
    await writeFile(path.join(given, 'wishes.txt'), '140 cm');
    const { asked, to } = await claude(stream([{ type: 'tool_use', id: 't1', name: 'read_file', input: { path: path.join(given, 'wishes.txt') } }], 'tool_use'));
    const { job: work } = await job({ reads: [given] });
    await anthropic.run(to, work);
    expect(JSON.stringify(asked[1]!.messages.at(-1))).toContain('140 cm');
  });

  it('gives work to its team and hands their report back', async () => {
    const { asked, to } = await claude(
      stream([{ type: 'tool_use', id: 't1', name: 'delegate', input: { to: 'Scout', task: 'Find examples', brief: 'Find three examples.' } }], 'tool_use'),
      stream([{ type: 'text', text: 'Found three.' }], 'end_turn'),
      stream([{ type: 'text', text: 'Scout found three.' }], 'end_turn'),
    );
    const { job: work, activity } = await job({ team: [{ name: 'Scout', does: 'Finds things.', instructions: 'You are Scout.', readOnly: true }] });
    const { report, usage } = await anthropic.run(to, work);
    expect(report).toBe('Scout found three.');
    expect(usage).toEqual({ input: 30, output: 15 });
    expect(asked[1]).toMatchObject({ system: 'You are Scout.' });
    expect(asked[1]!.tools.map((tool: { name: string }) => tool.name)).toEqual(['list_files', 'read_file']);
    expect(activity()).toEqual(['Scout: Find examples [running]', 'Scout: Find examples [done]']);
  });

  it('only thinks when it is the brain', async () => {
    const { asked, to } = await claude();
    const { job: work } = await job({ thinkOnly: true });
    await anthropic.run(to, work);
    expect(asked[0]!.tools ?? []).toEqual([]);
  });

  it('explains a refusal', async () => {
    const { to } = await claude(stream([], 'refusal'));
    const { job: work } = await job();
    await expect(anthropic.run(to, work)).rejects.toMatchObject({ problem: { title: 'Claude declined this request' } });
  });

  it('goes on without the fallback option where it is not supported', async () => {
    const bodies: Record<string, unknown>[] = [];
    const baseUrl = await serve((url, body) => {
      if (url.startsWith('/v1/models')) return list;
      bodies.push(body);
      return body.fallbacks
        ? { status: 400, text: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'fallbacks: not supported' } }) }
        : stream([{ type: 'text', text: 'Fine.' }], 'end_turn');
    });
    const { job: work } = await job();
    expect((await anthropic.run(link('anthropic', { baseUrl }, 'key'), work)).report).toBe('Fine.');
    expect(bodies).toHaveLength(2);
  });
});

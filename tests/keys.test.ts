import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Keys } from '../src/main/keys';
import { type Home, home, vault } from './helpers/home';
import { program } from './helpers/job';
import { place } from './helpers/place';
import { Service } from './helpers/service';

describe('API keys', () => {
  it('are kept, but never written down in the open', async () => {
    const file = path.join(await place(), 'keys.json');
    const keys = new Keys(file, vault);
    await keys.load();
    await keys.set('claude', 'sk-secret');
    expect(await readFile(file, 'utf8')).not.toContain('sk-secret');
    const later = new Keys(file, vault);
    await later.load();
    expect(later.get('claude')).toBe('sk-secret');
    await later.delete('claude');
    expect(await readFile(file, 'utf8')).toBe('{}');
  });

  it('are only remembered until Brahma closes when this PC cannot encrypt', async () => {
    const file = path.join(await place(), 'keys.json');
    const keys = new Keys(file, { ...vault, isAsyncEncryptionAvailable: async () => false });
    await keys.set('claude', 'sk-secret');
    expect(keys.get('claude')).toBe('sk-secret');
    await expect(readFile(file)).rejects.toThrow();
  });

  it('that another Windows account sealed are asked for again', async () => {
    const file = path.join(await place(), 'keys.json');
    const keys = new Keys(file, vault);
    await keys.set('claude', 'sk-secret');
    const other = new Keys(file, { ...vault, decryptStringAsync: async () => Promise.reject(new Error('no')) });
    await other.load();
    expect(other.get('claude')).toBeUndefined();
  });

  it('show their last four characters, unless they are too short for that', async () => {
    const keys = new Keys(path.join(await place(), 'keys.json'), vault);
    await keys.set('claude', 'sk-ant-0123456789-wxyz');
    await keys.set('grok', 'short');
    expect([keys.end('claude'), keys.end('grok'), keys.end('muse')]).toEqual(['wxyz', '', undefined]);
  });
});

describe('The key of an agent', () => {
  const KEY = 'sk-made-up-0123456789-wxyz';
  let it_: Home;
  let service: Service;
  let wanted: { kind: 'openai'; baseUrl: string };

  beforeEach(async () => {
    it_ = await home();
    service = new Service(() => 'Here.', KEY);
    wanted = { kind: 'openai', baseUrl: await service.open() };
  });
  afterEach(() => {
    service.close();
    it_.close();
  });
  const agent = (id: string) => it_.core.registry.list().find((one) => one.id === id);

  it('connects it, and brings in an AI that only needed a key. The window never sees the key', async () => {
    const joined = await it_.api.connectAgent('deepseek', wanted, ` ${KEY}\n`);
    expect(joined).toMatchObject({ name: 'DeepSeek', plugin: true, health: { state: 'ready' }, keyEnd: 'wxyz' });
    expect(agent('deepseek')).toEqual(joined);
    expect(JSON.stringify(it_.events)).not.toContain(KEY);
    const { threadId } = await it_.api.send({ channel: 'deepseek', text: 'Are you there?' });
    await it_.until(() => it_.messages(threadId).some(({ text }) => text === 'Here.'));
  });

  it('is not kept when the service refuses it, and what worked before goes on working', async () => {
    await it_.api.connectAgent('chatgpt', wanted, KEY);
    const before = agent('chatgpt');
    await expect(it_.api.connectAgent('chatgpt', wanted, 'sk-made-up-9876543210-nope')).rejects.toMatchObject({
      problem: { title: 'ChatGPT isn’t connected', fix: expect.stringContaining('didn’t accept the key') },
    });
    await expect(it_.api.connectAgent('chatgpt', wanted, '••••wxyz')).rejects.toMatchObject({ problem: { title: 'That isn’t a whole key' } });
    expect(agent('chatgpt')).toEqual(before);
    await expect(it_.api.connectAgent('grok', wanted, 'sk-made-up-9876543210-nope')).rejects.toThrow();
    expect(agent('grok')).toBeUndefined();
  });

  it('is kept when the service can’t be reached right now', async () => {
    service.close();
    expect(await it_.api.connectAgent('chatgpt', wanted, KEY)).toMatchObject({ health: { state: 'unreachable' }, keyEnd: 'wxyz' });
  });

  it('only goes to the way that needs it', async () => {
    await it_.api.connectAgent('chatgpt', wanted, KEY);
    const keyFor = (kind: 'openai' | 'codex') => it_.core.registry.link(agent('chatgpt')!, { kind }).key;
    expect([keyFor('openai'), keyFor('codex')]).toEqual([KEY, undefined]);
  });

  it('stays when the agent is disconnected, and takes the connection along when it is deleted', async () => {
    await it_.api.connectAgent('chatgpt', wanted, KEY);
    expect(await it_.api.disconnectAgent('chatgpt')).toMatchObject({ health: { state: 'off' }, keyEnd: 'wxyz' });
    expect(await it_.api.connectAgent('chatgpt', wanted)).toMatchObject({ health: { state: 'ready' } });
    const { connection, health, keyEnd } = await it_.api.forgetKey('chatgpt');
    expect([connection, health.state, keyEnd]).toEqual([undefined, 'off', undefined]);
  });

  it('can be deleted without disturbing an agent that works another way', async () => {
    await it_.api.connectAgent('chatgpt', wanted, KEY);
    const command = await program('process.exit();');
    await it_.api.connectAgent('chatgpt', { kind: 'codex', command });
    expect(await it_.api.forgetKey('chatgpt')).toMatchObject({ connection: { kind: 'codex' }, health: { state: 'ready' }, keyEnd: undefined });
  });
});

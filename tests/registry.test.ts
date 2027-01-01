import { once } from 'node:events';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { PLUGINS } from '../src/main/agents/catalog';
import { type Home, home, served } from './helpers/home';
import { Service } from './helpers/service';

/* What Brahma knows of its agents, also while they take their time, as a home server does that is switched off. */

let it_: Home;
let fast: Service;
let slow: Server;
/** Answers that the slow service still owes. */
let owed: ServerResponse[];

beforeEach(async () => {
  it_ = await home();
  fast = new Service(() => 'Here.');
  owed = [];
  slow = createServer((_, response) => owed.push(response));
  await once(slow.listen(0, '127.0.0.1'), 'listening');
  it_.api.addAgent(served('Gemma', await fast.open()));
});

afterEach(async () => {
  slow.closeAllConnections();
  slow.close();
  fast.close();
  await it_.close();
});

const connect = async (baseUrl?: string) => it_.api.connectAgent('gemma', { kind: 'openai', baseUrl });
const slowly = () => connect(`http://127.0.0.1:${(slow.address() as AddressInfo).port}`);

it('knows an agent from the catalog as it is today, and leaves one of its owner’s own alone', () => {
  const [listed] = PLUGINS.find(({ id }) => id === 'deepseek')!.options;
  const old = { ...served('DeepSeek', ''), options: [{ ...listed!, baseUrl: 'https://moved.example.com' }] };
  expect(it_.api.addAgent(old)).toMatchObject({ options: [listed] });
  expect(it_.api.addAgent(served('Grok', 'http://127.0.0.1:1'))).toMatchObject({ options: [{ baseUrl: 'http://127.0.0.1:1' }] });
});

it('goes by the newest look, even when an older one comes back later', async () => {
  const first = slowly();
  await it_.until(() => owed.length);
  expect(await connect()).toMatchObject({ health: { state: 'ready' } });
  owed[0]!.writeHead(500).end();
  expect(await first).toMatchObject({ health: { state: 'ready' } });
});

it('goes on when an agent is removed while it is being looked at', async () => {
  void slowly().catch(() => undefined);
  await it_.until(() => owed.length);
  it_.core.registry.checkAll();
  await it_.until(() => owed.length === 2);
  await it_.api.removeAgent('gemma');
  for (const response of owed) response.writeHead(500).end();
  await it_.core.registry.settled;
});

it('does not hold up the first answer for an agent that never answers', async () => {
  void slowly().catch(() => undefined);
  it_.core.registry.checkAll();
  await it_.core.registry.settled;
  expect(it_.core.registry.get('gemma').health.state).toBe('checking');
}, 10_000);

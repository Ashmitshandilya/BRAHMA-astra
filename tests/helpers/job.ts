import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalAnswer, Connection, ConnectionKind } from '@shared/types';
import type { Ask, Job, JobEvent, Link } from '../../src/main/connect/connector';
import { place } from './place';

/** A stand-in for a command-line agent: a small script with this body. */
export async function program(body: string): Promise<string> {
  const file = path.join(await place(), 'agent.mjs');
  const lines = "import { createInterface } from 'node:readline';\nconst lines = createInterface({ input: process.stdin });\n";
  const send = 'const send = (message) => process.stdout.write(`${JSON.stringify(message)}\\n`);\n';
  await writeFile(file, `#!${process.execPath}\n${lines}${send}${body}`);
  if (process.platform === 'win32') {
    // There, npm puts a launcher in front of every program it installs.
    const launcher = file.replace('.mjs', '.cmd');
    await writeFile(launcher, `@"${process.execPath}" "%~dp0agent.mjs" %*\r\n`);
    return launcher;
  }
  await chmod(file, 0o755);
  return file;
}

const WITH_KEY = new Set<ConnectionKind>(['openai', 'anthropic', 'claude-code-key']);

export function link(kind: ConnectionKind, connection: Partial<Connection> = {}, key?: string): Link {
  return {
    name: 'Agent',
    connection: { kind, ...connection },
    option: { kind, label: '', note: '', billing: 'free', keyUrl: WITH_KEY.has(kind) ? 'https://example.com' : undefined },
    key,
  };
}

/** A job that writes down everything that happens. */
export async function job(change: Partial<Job> = {}, answer: ApprovalAnswer = { optionId: 'allow' }) {
  const events: JobEvent[] = [];
  const asks: Ask[] = [];
  const stop = new AbortController();
  const full: Job = {
    system: 'Be useful.',
    turns: [{ role: 'user', text: 'Hello' }],
    folder: await place(),
    reads: [],
    access: 'ask',
    team: [],
    inProject: false,
    thinkOnly: false,
    signal: stop.signal,
    on: (event) => events.push(event),
    ask: async (ask) => {
      asks.push(ask);
      return answer;
    },
    ...change,
  };
  const text = () => events.map((event) => (event.type === 'text' ? event.text : '')).join('');
  const activity = () =>
    events.flatMap((event) => (event.type === 'activity' ? [`${event.activity.label} [${event.activity.state}]`] : []));
  return { job: full, events, asks, text, activity, stop: () => stop.abort(new Error('Stopped')) };
}

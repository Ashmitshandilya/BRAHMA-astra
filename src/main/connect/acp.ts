import * as acp from '@agentclientprotocol/sdk';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import type { ActivityKind, Health } from '@shared/types';
import { endTree, findProgram, start } from '../programs';
import { asTranscript, type Connector, type Job, type JobResult, type Link, oneLine, Trouble } from './connector';

/* Any agent on this PC that speaks the open Agent Client Protocol. */

const KINDS: Record<string, ActivityKind> = {
  read: 'read',
  search: 'read',
  edit: 'edit',
  delete: 'edit',
  move: 'edit',
  execute: 'run',
  fetch: 'web',
};

function program(link: Link): Promise<string | undefined> {
  return findProgram(link.connection.command || link.option.command || '');
}

function inside(folder: string, file: string): string {
  const full = path.resolve(folder, file);
  if (full !== folder && !full.startsWith(folder + path.sep)) throw new Error('That path is outside the working folder.');
  return full;
}

async function run(link: Link, job: Job): Promise<JobResult> {
  const command = link.connection.command || link.option.command;
  const found = await program(link);
  if (!found) {
    throw new Trouble({
      title: `${link.name} isn’t installed on this PC`,
      fix: command ? `Brahma looked for a program called “${command}”.` : 'Add the program in the connection panel.',
      action: 'connect',
    });
  }
  const child = start(found, link.connection.args ?? link.option.args ?? [], {
    cwd: job.folder,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let complaints = '';
  child.stderr?.on('data', (data) => (complaints = (complaints + data).slice(-2000)));
  const closed = new Promise<never>((_, reject) => {
    child.on('error', reject);
    child.on('close', () => reject(new Error(complaints || 'The program closed without an answer.')));
  });
  closed.catch(() => undefined);
  const stream = acp.ndJsonStream(
    Writable.toWeb(child.stdin!) as WritableStream<Uint8Array>,
    Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>,
  );
  let report = '';
  let spoke = false;
  const labels = new Map<string, { kind: ActivityKind; label: string }>();
  const mayWrite = !job.thinkOnly && job.access !== 'read';

  const app = acp
    .client({ name: 'brahma' })
    .onNotification(acp.methods.client.session.update, ({ params: { update } }) => {
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
        if (!report && spoke) job.on({ type: 'text', text: '\n\n' });
        spoke = true;
        report += update.content.text;
        job.on({ type: 'text', text: update.content.text });
      }
      if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        const known = labels.get(update.toolCallId);
        const shown = {
          kind: update.kind ? (KINDS[update.kind] ?? 'tool') : (known?.kind ?? 'tool'),
          label: update.title ? oneLine(update.title, 80) : (known?.label ?? 'Using a tool'),
        };
        labels.set(update.toolCallId, shown);
        // Text before a tool call is a remark. The report is whatever comes after the last one.
        if (update.sessionUpdate === 'tool_call' && report) report = '';
        const state = update.status === 'completed' ? 'done' : update.status === 'failed' ? 'failed' : 'running';
        job.on({ type: 'activity', activity: { id: update.toolCallId, ...shown, state } });
      }
    })
    .onRequest(acp.methods.client.session.requestPermission, async ({ params: request }) => {
      const no = { outcome: { outcome: 'cancelled' as const } };
      if (!mayWrite) return no;
      const answer = await job.ask({
        title: `${link.name} wants to ${oneLine(request.toolCall.title ?? 'use a tool', 80)}`,
        options: request.options.map((option) => ({
          id: option.optionId,
          label: option.name,
          tone: option.kind.startsWith('reject') ? 'deny' : option.kind === 'allow_always' ? 'always' : 'allow',
        })),
      });
      return answer.optionId ? { outcome: { outcome: 'selected', optionId: answer.optionId } } : no;
    })
    .onRequest(acp.methods.client.fs.readTextFile, async ({ params }) => ({
      content: await readFile(inside(job.folder, params.path), 'utf8'),
    }))
    .onRequest(acp.methods.client.fs.writeTextFile, async ({ params }) => {
      if (!mayWrite) throw new Error('This agent may only read.');
      await writeFile(inside(job.folder, params.path), params.content);
      return {};
    });

  try {
    const talk = app.connectWith(stream, async (agent) => {
      await agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: mayWrite } },
      });
      const { sessionId } = await agent.request(acp.methods.agent.session.new, { cwd: job.folder, mcpServers: [] });
      const stop = () => void agent.notify(acp.methods.agent.session.cancel, { sessionId });
      job.signal.addEventListener('abort', stop, { once: true });
      const text = `${job.system}\n\n---\n\n${asTranscript(job.turns, link.name)}`;
      return agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: 'text', text }] });
    });
    const aborted = new Promise<never>((_, reject) => {
      job.signal.addEventListener('abort', () => setTimeout(() => reject(job.signal.reason), 1000), { once: true });
    });
    const { stopReason } = await Promise.race([talk, closed, aborted]);
    if (stopReason === 'refusal') throw new Trouble({ title: `${link.name} declined this request`, fix: 'Say it another way.' });
    return { report: report.trim() };
  } catch (error) {
    if (job.signal.aborted) throw job.signal.reason;
    if (error instanceof Trouble) throw error;
    // When the connection drops because the program closed, what the program said last is the real reason.
    const cause = await Promise.race([closed, wait(300, error)]).catch((reason: unknown) => reason);
    const text = cause instanceof Error ? cause.message : String(cause);
    throw new Trouble(
      /auth/i.test(text)
        ? { title: `${link.name} is signed out`, fix: 'Open it in a terminal and sign in, then try again.', action: 'connect' }
        : { title: `${link.name} stopped with an error`, fix: oneLine(text, 300), action: 'retry' },
    );
  } finally {
    endTree(child);
  }
}

async function check(link: Link): Promise<Health> {
  const command = link.connection.command || link.option.command;
  if (!command) return { state: 'missing', detail: 'Choose the program that starts this agent.' };
  return (await program(link))
    ? { state: 'ready', detail: 'Installed. It keeps its own sign-in, so the first message will tell if it needs one.', billing: link.option.billing }
    : { state: 'missing', detail: `There is no program called “${command}” on this PC.` };
}

const models: Connector['models'] = async () => [];

export const acpAgent: Connector = { check, models, run };

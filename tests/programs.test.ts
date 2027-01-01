import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { acpAgent } from '../src/main/connect/acp';
import { claudeCode } from '../src/main/connect/claude-code';
import { codex } from '../src/main/connect/codex';
import { job, link, program } from './helpers/job';
import { place } from './helpers/place';

/* The agents that run as programs on this PC, played by small scripts that speak the same language. */

describe('Claude Code', () => {
  const answer = `
    const stream = (event) => send({ type: 'stream_event', event });
    const say = (text) => {
      stream({ type: 'content_block_start', content_block: { type: 'text' } });
      stream({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
    };
    const done = (result) => send({ type: 'result', subtype: 'success', result, usage: { input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 2 } });
  `;

  it('streams, shows its work, asks before it acts, and keeps the session', async () => {
    const command = await program(`${answer}
      send({ type: 'system', subtype: 'init', session_id: 's-1', model: 'claude-test' });
      lines.on('line', (line) => {
        const message = JSON.parse(line);
        if (message.type === 'user') {
          say('Writing it.');
          send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/w/brief.md' } }] } });
          send({ type: 'assistant', parent_tool_use_id: 't0', message: { content: [{ type: 'tool_use', id: 't2', name: 'Agent', input: { subagent_type: 'brahma:scout', description: 'Look around' } }] } });
          send({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: '/w/brief.md' }, permission_suggestions: [{}] } });
        } else if (message.type === 'control_response') {
          const ok = message.response.response.behavior === 'allow';
          send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: !ok }] } });
          say(ok ? 'Done.' : 'I left it.');
          done(ok ? 'Done.' : 'I left it.');
        }
      });`);
    const allowed = await job();
    await expect(claudeCode.run(link('claude-code', { command }), allowed.job)).resolves.toEqual({ report: 'Done.', usage: { input: 7, output: 2 } });
    expect(allowed.text()).toBe('Writing it.\n\nDone.');
    expect(allowed.activity()).toEqual(['Writing brief.md [running]', 'Scout: Look around [running]', 'Writing brief.md [done]']);
    expect(allowed.asks[0]).toMatchObject({ title: 'Agent wants to write a file', file: '/w/brief.md', options: [{ id: 'allow' }, { id: 'always' }, { id: 'deny' }] });
    expect(allowed.events).toContainEqual({ type: 'session', id: 's-1' });

    const denied = await job({}, {});
    expect((await claudeCode.run(link('claude-code', { command }), denied.job)).report).toBe('I left it.');
    expect(denied.activity().at(-1)).toBe('Writing brief.md [failed]');
  });

  it('passes a question on and brings the answer back', async () => {
    const command = await program(`${answer}
      const questions = [{ question: 'Which wood?', header: 'Wood', options: [{ label: 'Oak' }, { label: 'Ash' }], multiSelect: false }];
      lines.on('line', (line) => {
        const message = JSON.parse(line);
        if (message.type === 'user') send({ type: 'control_request', request_id: 'r', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions } } });
        else done(message.response.response.updatedInput.answers['Which wood?']);
      });`);
    const { job: work, asks } = await job({}, { answers: { 'Which wood?': 'Oak' } });
    expect((await claudeCode.run(link('claude-code', { command }), work)).report).toBe('Oak');
    expect(asks[0]).toMatchObject({ questions: [{ question: 'Which wood?', multiple: false, options: [{ label: 'Oak' }, { label: 'Ash' }] }] });
  });

  it('passes words that start with a slash on as words, not as one of its own commands', async () => {
    const command = await program(`${answer}
      lines.on('line', (line) => done(JSON.stringify(JSON.parse(line).message.content)));`);
    const { job: work } = await job({ turns: [{ role: 'user', text: '/compact version, please' }] });
    expect((await claudeCode.run(link('claude-code', { command }), work)).report).toBe('" /compact version, please"');
  });

  it('starts with the right limits for the brain, for reading, and for a project', async () => {
    const command = await program(`${answer} lines.on('line', () => done(process.argv.slice(2).join('|')));`);
    const args = async (change: Parameters<typeof job>[0]) => (await claudeCode.run(link('claude-code', { command }), (await job(change)).job)).report;
    const brain = await args({ thinkOnly: true });
    expect(brain).toContain('|--tools||');
    expect(brain).toContain('--no-session-persistence');
    expect(brain).not.toContain('--plugin-dir');
    expect(await args({ access: 'read' })).toContain('|--tools|Read,');
    expect(await args({ access: 'edit' })).toContain('|--permission-mode|acceptEdits');
    expect(await args({ inProject: true, pluginFolder: '/p', reads: ['/r'], session: 's-9' })).toMatch(
      /--setting-sources\|user,project,local\|.*--plugin-dir\|\/p\|--add-dir\|\/r\|--resume\|s-9/,
    );
  });

  it('explains being signed out, and a crash', async () => {
    const signedOut = await program(`lines.on('line', () => send({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }));`);
    const crash = await program(`console.error('Out of memory'); process.exit(3);`);
    const { job: work } = await job();
    await expect(claudeCode.run(link('claude-code', { command: signedOut }), work)).rejects.toMatchObject({ problem: { title: 'Claude Code is signed out', action: 'connect' } });
    await expect(claudeCode.run(link('claude-code', { command: crash }), work)).rejects.toMatchObject({ problem: { fix: 'Out of memory', action: 'retry' } });
    await expect(claudeCode.run(link('claude-code', { command: '/nowhere' }), work)).rejects.toMatchObject({ problem: { title: 'Claude Code isn’t installed on this PC' } });
  });

  it('works with a key instead of a sign-in, and says what is wrong with the key', async () => {
    const command = await program(`${answer} lines.on('line', () => done(String(process.env.ANTHROPIC_API_KEY)));`);
    const { job: work } = await job();
    expect((await claudeCode.run(link('claude-code-key', { command }, 'k-1'), work)).report).toBe('k-1');
    expect((await claudeCode.run(link('claude-code', { command }), work)).report).not.toBe('k-1');
    const failing = async (result: string) => {
      const broken = await program(`lines.on('line', () => send({ type: 'result', subtype: 'success', is_error: true, result: '${result}' }));`);
      return claudeCode.run(link('claude-code-key', { command: broken }, 'k-1'), work);
    };
    await expect(failing('Invalid API key · Fix external API key')).rejects.toMatchObject({ problem: { title: 'Agent didn’t accept the key' } });
    await expect(failing('Credit balance is too low')).rejects.toMatchObject({ problem: { title: 'The Agent account has no credit left' } });
  });

  it('stops when told to', async () => {
    const command = await program(`lines.on('line', () => send({ type: 'system', subtype: 'init', session_id: 's', model: 'm' }));`);
    const { job: work, stop, events } = await job();
    const running = claudeCode.run(link('claude-code', { command }), work);
    await expect.poll(() => events.length).toBeGreaterThan(0);
    stop();
    await expect(running).rejects.toThrow('Stopped');
  });

  it('knows whether it is signed in, and which models there are', async () => {
    const command = await program(`
      if (process.argv[2] === 'auth') send({ loggedIn: true, authMethod: 'claude.ai' }), process.exit();
      console.log('a stray line');
      lines.on('line', (line) => send({ type: 'control_response', response: { request_id: JSON.parse(line).request_id, response: { models: [{ value: 'default', displayName: 'Default' }, { value: 'opus', displayName: 'Opus', description: 'Best' }] } } }));`);
    expect(await claudeCode.check(link('claude-code', { command }))).toMatchObject({ state: 'ready', billing: 'plan' });
    expect(await claudeCode.models(link('claude-code', { command }))).toEqual([{ id: '', label: 'Default', note: '' }, { id: 'opus', label: 'Opus', note: 'Best' }]);
    const out = await program(`send({ loggedIn: false });`);
    expect(await claudeCode.check(link('claude-code', { command: out }))).toMatchObject({ state: 'signed-out' });
    expect(await claudeCode.check(link('claude-code', { command: '/nowhere' }))).toMatchObject({ state: 'missing' });
  });
});

describe('Codex', () => {
  it('reads its events, and its last message is the report', async () => {
    const command = await program(`
      let prompt = '';
      lines.on('line', (line) => (prompt += line + '\\n'));
      lines.on('close', () => {
        send({ type: 'thread.started', thread_id: 'th-1' });
        send({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'Looking.' } });
        send({ type: 'item.started', item: { id: 'i2', type: 'command_execution', command: 'ls' } });
        send({ type: 'item.completed', item: { id: 'i2', type: 'command_execution', command: 'ls', exit_code: 0 } });
        send({ type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: [process.argv.slice(2).join('|'), prompt].join('@') } });
        send({ type: 'turn.completed', usage: { input_tokens: 8, output_tokens: 2 } });
      });`);
    const { job: work, events, activity } = await job({ access: 'edit' });
    const { report, usage } = await codex.run(link('codex', { command }), work);
    const [args, prompt] = report.split('@');
    expect(args).toContain('--sandbox|workspace-write');
    expect(prompt).toContain('Be useful.\n\n---\n\nHello');
    expect(usage).toEqual({ input: 8, output: 2 });
    expect(activity()).toEqual(['Running a command [running]', 'Running a command [done]']);
    expect(events).toContainEqual({ type: 'session', id: 'th-1' });
    const next = await codex.run(link('codex', { command }), { ...work, access: 'read', session: 'th-1' });
    expect(next.report).toMatch(/--sandbox\|read-only.*\|resume\|th-1\|-@/);
  });

  it('explains a failed turn', async () => {
    const command = await program(`send({ type: 'turn.failed', error: { message: '401 Unauthorized' } }); process.exitCode = 1; lines.close();`);
    const { job: work } = await job();
    await expect(codex.run(link('codex', { command }), work)).rejects.toMatchObject({ problem: { title: 'Codex is signed out' } });
  });
});

describe('an agent that speaks the Agent Client Protocol', () => {
  const sdk = import.meta.resolve('@agentclientprotocol/sdk');
  const agent = (prompt: string) =>
    program(`
      import { Readable, Writable } from 'node:stream';
      import * as acp from ${JSON.stringify(sdk)};
      lines.close();
      const { agent: a, client: c } = acp.methods;
      acp.agent({ name: 'test' })
        .onRequest(a.initialize, () => ({ protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: {} }))
        .onRequest(a.session.new, ({ params }) => ({ sessionId: params.cwd }))
        .onNotification(a.session.cancel, () => undefined)
        .onRequest(a.session.prompt, async ({ params: { sessionId, prompt }, client }) => {
          const update = (update) => client.notify(c.session.update, { sessionId, update });
          const say = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
          ${prompt}
        })
        .connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));`);

  it('streams, asks, writes inside the folder only, and reports what came last', async () => {
    const command = await agent(`
      await say('Let me see.');
      await update({ sessionUpdate: 'tool_call', toolCallId: 't', title: 'Write notes', kind: 'edit', status: 'pending' });
      const answer = await client.request(c.session.requestPermission, { sessionId, toolCall: { toolCallId: 't', title: 'Write notes' }, options: [{ optionId: 'y', name: 'Yes', kind: 'allow_once' }, { optionId: 'n', name: 'No', kind: 'reject_once' }] });
      await client.request(c.fs.writeTextFile, { sessionId, path: sessionId + '/notes.md', content: 'oak' });
      const out = await client.request(c.fs.writeTextFile, { sessionId, path: '/tmp/elsewhere.md', content: 'x' }).catch(() => 'refused');
      await update({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' });
      await say(answer.outcome.optionId + ' ' + out);
      return { stopReason: 'end_turn' };`);
    const { job: work, text, asks, activity } = await job({}, { optionId: 'y' });
    await expect(acpAgent.run(link('acp', { command }), work)).resolves.toEqual({ report: 'y refused' });
    expect(text()).toBe('Let me see.\n\ny refused');
    expect(asks[0]!.title).toBe('Agent wants to Write notes');
    expect(activity()).toEqual(['Write notes [running]', 'Write notes [done]']);
    expect(await readFile(path.join(work.folder, 'notes.md'), 'utf8')).toBe('oak');
  });

  it('opens what was handed over, also piece by piece, and nothing else', async () => {
    const [handed, other] = [path.join(await place(), 'woods.txt'), path.join(await place(), 'private.txt')];
    await writeFile(handed, 'oak\nash\nelm\nfir');
    await writeFile(other, 'secret');
    const command = await agent(`
      const read = async (path, part) => (await client.request(c.fs.readTextFile, { sessionId, path, ...part }).catch(() => ({ content: 'refused' }))).content;
      const change = await client.request(c.fs.writeTextFile, { sessionId, path: ${JSON.stringify(handed)}, content: 'x' }).catch(() => 'refused');
      await say(JSON.stringify([await read(${JSON.stringify(handed)}, { line: 2, limit: 2 }), await read(${JSON.stringify(other)}), change]));
      return { stopReason: 'end_turn' };`);
    const { job: work } = await job({ reads: [path.dirname(handed)] });
    const { report } = await acpAgent.run(link('acp', { command }), work);
    expect(JSON.parse(report)).toEqual(['ash\nelm', 'refused', 'refused']);
  });

  it('explains a program that closes at once', async () => {
    const command = await program(`console.error('Please sign in: authentication required'); process.exit(1);`);
    const { job: work } = await job();
    await expect(acpAgent.run(link('acp', { command }), work)).rejects.toMatchObject({ problem: { title: 'Agent is signed out' } });
  });
});

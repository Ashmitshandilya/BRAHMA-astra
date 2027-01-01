import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HEAD } from '@shared/types';
import { type Home, home, served } from './helpers/home';
import { program } from './helpers/job';
import { type Ask, Service } from './helpers/service';

/* The whole way a task goes: from the owner's words to a plan, to the agents, and back to the owner. */

const plan = (steps: object[], title = 'Desks') => `Muse first, then Claude.\n\n\`\`\`brahma-plan\n${JSON.stringify({ title, steps })}\n\`\`\``;
const TWO_STEPS = [
  { id: 'look', agent: 'muse', title: 'Compare desks', brief: 'Compare three desks.', skills: ['compare-options', 'made-up'] },
  { id: 'write', agent: 'claude', title: 'Write the brief', brief: 'Write one page.', after: ['look'] },
];

describe('a task', () => {
  let it_: Home;
  let brain: Service;
  let muse: Service;
  let claude: Service;
  let think: (ask: Ask) => ReturnType<ConstructorParameters<typeof Service>[0]>;
  let analyse: typeof think;
  let build: typeof think;

  beforeEach(async () => {
    think = (ask) => (ask.last.includes('All the work on') ? 'The oak desk wins.\n```brahma-next\n{"moves":[{"label":"Order it","say":"Order the oak desk."}]}\n```' : plan(TWO_STEPS));
    analyse = () => 'Oak is strongest.';
    build = () => 'Brief written.';
    brain = new Service((ask) => think(ask));
    muse = new Service((ask) => analyse(ask));
    claude = new Service((ask) => build(ask));
    it_ = await home();
    // Any agent can be reached through a service, so the brain and both agents get one each.
    it_.api.addAgent(served('Thinker', await brain.open()));
    it_.api.changeAgent('thinker', { onBench: true });
    await it_.api.connectAgent('thinker', { kind: 'openai' });
    await it_.api.connectAgent('muse', { kind: 'openai', baseUrl: await muse.open() }, 'key-m');
    await it_.api.connectAgent('claude', { kind: 'openai', baseUrl: await claude.open() }, 'key-c');
    it_.api.changeSettings({ brainAgentId: 'thinker' });
  });

  afterEach(async () => {
    for (const service of [brain, muse, claude]) service.close();
    await it_.close();
  });

  const ask = async (text: string, threadId?: string) => (await it_.api.send({ channel: HEAD, threadId, text })).threadId;

  it('is planned, waits for a yes, is carried out in order, and is reported back', async () => {
    const threadId = await ask('Find me a desk and write a brief.');
    const mission = await it_.until(() => it_.mission());
    expect(mission).toMatchObject({ status: 'proposed', title: 'Desks', demo: false });
    expect(mission.steps.map(({ id, agentId, dependsOn, skills }) => ({ id, agentId, dependsOn, skills }))).toEqual([
      { id: '1', agentId: 'muse', dependsOn: [], skills: ['compare-options'] },
      { id: '2', agentId: 'claude', dependsOn: ['1'], skills: [] },
    ]);
    expect(muse.asks).toHaveLength(0);

    await ask('yes, go ahead', threadId);
    await it_.until(() => it_.mission()?.status === 'done');
    expect(it_.mission()!.steps.map((step) => step.status)).toEqual(['reported', 'reported']);

    // Muse got the brief with the skill. Claude got Muse's report.
    expect(muse.asks[0]!.last).toContain('Compare three desks.');
    expect(muse.asks[0]!.last).toContain('Skill: compare-options');
    expect(claude.asks[0]!.last).toContain('Oak is strongest.');

    const digest = it_.messages(threadId).at(-1)!;
    expect(digest).toMatchObject({ digest: true, text: 'The oak desk wins.', moves: [{ label: 'Order it', say: 'Order the oak desk.' }] });
    expect(brain.asks.at(-1)!.last).toContain('## Muse: Compare desks\nOak is strongest.');
    // Each agent has the step in its own channel.
    expect(it_.core.threads.list().filter((thread) => thread.missionId).map((thread) => thread.channel).sort()).toEqual(['claude', 'muse']);
  });

  it('goes to the right agents when their names are in another script', async () => {
    const { baseUrl } = it_.core.registry.get('muse').connection!;
    for (const name of ['सहायक', 'मित्र']) {
      it_.api.addAgent(served(name, baseUrl!));
      await it_.api.connectAgent(name, { kind: 'openai' });
    }
    think = () => plan([{ agent: 'मित्र' }, { agent: 'सहायक' }, { agent: '' }].map((step, id) => ({ id: String(id), title: 'Look', brief: 'Look.', ...step })));
    await ask('Look into desks.');
    const mission = await it_.until(() => it_.mission());
    expect(mission.steps.map(({ agentId }) => agentId)).toEqual(['मित्र', 'सहायक', 'claude']);
  });

  it('starts at once when told to go ahead on its own', async () => {
    it_.api.changeSettings({ mode: 'go' });
    await ask('Find me a desk.');
    await it_.until(() => it_.mission()?.status === 'done');
  });

  it('runs independent steps side by side and keeps both of their threads', async () => {
    it_.api.changeSettings({ mode: 'go' });
    let inside = 0;
    let most = 0;
    const slow = async () => {
      most = Math.max(most, ++inside);
      await new Promise((resolve) => setTimeout(resolve, 80));
      inside--;
      return 'Done.';
    };
    analyse = slow;
    build = slow;
    think = (said) => (said.last.includes('All the work on') ? 'Both are in.' : plan(TWO_STEPS.map((step) => ({ ...step, after: [] }))));
    await ask('Do both.');
    await it_.until(() => it_.mission()?.status === 'done');
    expect(most).toBe(2);
    expect(it_.mission()!.steps.every((step) => step.threadId)).toBe(true);
  });

  it('gets stuck on a failed step, says why, and goes on when the step is given to someone else', async () => {
    it_.api.changeSettings({ mode: 'go' });
    analyse = () => ({ status: 401, message: 'bad key' });
    await ask('Find me a desk.');
    const mission = await it_.until(() => it_.mission()?.status === 'stuck' && it_.mission());
    expect(mission.steps.map((step) => step.status)).toEqual(['failed', 'waiting']);
    expect(mission.steps[0]!.problem).toMatchObject({ action: 'connect' });

    it_.api.retryStep(mission.id, '1', 'claude');
    await it_.until(() => it_.mission()?.status === 'done');
    expect(it_.mission()!.steps[0]).toMatchObject({ agentId: 'claude', status: 'reported' });
  });

  it('can skip a failed step and still read what there is', async () => {
    it_.api.changeSettings({ mode: 'go' });
    analyse = () => ({ status: 401, message: 'bad key' });
    await ask('Find me a desk.');
    const mission = await it_.until(() => it_.mission()?.status === 'stuck' && it_.mission());
    it_.api.skipStep(mission.id, '1');
    await it_.until(() => it_.mission()?.status === 'done');
    expect(brain.asks.at(-1)!.last).toContain('This step was skipped.');
  });

  it('tries once more by itself when a service is busy', async () => {
    it_.api.changeSettings({ mode: 'go' });
    let tries = 0;
    analyse = () => (++tries === 1 ? { status: 503, message: 'busy' } : 'Oak.');
    await ask('Find me a desk.');
    await it_.until(() => it_.mission()?.status === 'done', 12_000);
    expect(tries).toBe(2);
  }, 15_000);

  it('stops everything when told to, and picks it up again', async () => {
    it_.api.changeSettings({ mode: 'go' });
    let release = () => undefined as void;
    analyse = () => new Promise((resolve) => (release = () => resolve('Oak.')));
    await ask('Find me a desk.');
    const mission = await it_.until(() => it_.mission()?.steps[0]?.status === 'working' && muse.asks.length === 1 && it_.mission());
    it_.api.stopMission(mission.id);
    expect(mission.status).toBe('stopped');
    expect(mission.steps.map((step) => step.status)).toEqual(['stopped', 'stopped']);
    release();

    analyse = () => 'Oak after all.';
    it_.api.resumeMission(mission.id);
    await it_.until(() => it_.mission()?.status === 'done');
    expect(claude.asks.at(-1)!.last).toContain('Oak after all.');
  });

  it('keeps unfinished work when Brahma closes, without pretending it still runs', async () => {
    it_.api.changeSettings({ mode: 'go' });
    analyse = () => new Promise(() => undefined);
    await ask('Find me a desk.');
    await it_.until(() => it_.mission()?.steps[0]?.status === 'working' && muse.asks.length === 1);
    const again = await home(it_.root);
    expect(again.mission()).toMatchObject({ status: 'stopped', steps: [{ status: 'stopped' }, { status: 'waiting' }] });
    const thread = again.core.threads.list().find((candidate) => candidate.channel === 'muse')!;
    expect(again.messages(thread.id).at(-1)!.state).toBe('stopped');
    await again.core.registry.settled;
    await again.core.end();
  });

  it('asks the brain to repair a plan it cannot read', async () => {
    think = (said) => (said.last.includes('could not be read') ? plan(TWO_STEPS) : 'On it.\n```brahma-plan\n{"title": "Desks", "steps": [{"agent": }]}\n```');
    const threadId = await ask('Find me a desk.');
    await it_.until(() => it_.mission());
    expect(it_.messages(threadId).at(-1)!.text).toBe('On it.');
  });

  it('opens a skill when the brain asks for it', async () => {
    think = (said) => (said.last.includes('The skill find-leads') ? 'Leads need a reason to talk.' : '```brahma-open\n{"skill": "find-leads"}\n```');
    const threadId = await ask('How do you find leads?');
    const message = await it_.until(() => it_.messages(threadId).find((said) => said.author === 'brahma' && said.state === 'done'));
    expect(message).toMatchObject({ text: 'Leads need a reason to talk.', activity: [{ kind: 'skill' }] });
  });

  it('hands an agent the skill that is asked for with a slash in its own channel', async () => {
    const { threadId } = await it_.api.send({ channel: 'muse', text: 'Use /compare-options and/or your head.' });
    await it_.until(() => it_.messages(threadId).at(-1)?.state === 'done' && it_.messages(threadId).length === 2);
    expect(muse.asks[0]!.last).toContain('## Skill: compare-options');
    expect(it_.messages(threadId)[0]!.text).toBe('Use /compare-options and/or your head.');
  });

  it('opens the folder of a skill to the agent, and shows what it wants: a file by its place, a command word for word', async () => {
    const sketch = path.join(it_.root, 'sketch');
    await mkdir(sketch);
    await writeFile(path.join(sketch, 'SKILL.md'), '---\nname: sketch\ndescription: Draws things.\n---\nStart with shapes.md.');
    await writeFile(path.join(sketch, 'shapes.md'), 'Circles first.');
    const skill = await it_.api.importSkill(sketch);
    const command = await program(`
      const wish = (id, tool_name, input) => send({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name, input } });
      lines.on('line', (line) => {
        const message = JSON.parse(line);
        if (message.type === 'user') return wish('file', 'Write', { file_path: process.cwd() + '/out/plan.md' });
        if (message.response.request_id === 'file') return wish('run', 'Bash', { command: process.cwd() + '/go.sh https://example.com/a/../b' });
        const text = process.argv.join('|');
        send({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } });
        send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
        send({ type: 'result', subtype: 'success', result: text, usage: { input_tokens: 1, output_tokens: 1 } });
      });`);
    await it_.api.connectAgent('claude', { kind: 'claude-code', command });
    const { threadId } = await it_.api.send({ channel: 'claude', text: 'Use /sketch for the stand.' });
    const asked = (title: string) => it_.until(() => it_.core.approvals.list().find((approval) => approval.title === title));
    const file = await asked('Claude wants to write a file');
    expect(file.detail).toBe(path.join('out', 'plan.md'));
    it_.api.answerApproval(file.id, { optionId: 'allow' });
    const run = await asked('Claude wants to run a command');
    expect(run.detail).toMatch(/^(\/|[A-Z]:\\).+\/go\.sh https:\/\/example\.com\/a\/\.\.\/b$/);
    it_.api.answerApproval(run.id, { optionId: 'allow' });
    const answer = await it_.until(() => it_.messages(threadId).find((said) => said.author === 'claude' && said.state === 'done'));
    expect(answer.text).toContain(`|--add-dir|${skill.path}`);
  });

  it('remembers what it is told, once', async () => {
    think = () => 'Noted.\n```brahma-remember\n{"notes": ["Prefers oak"]}\n```';
    const threadId = await ask('I prefer oak.');
    await it_.until(() => it_.messages(threadId).at(-1)?.state === 'done');
    await ask('Really, oak.', threadId);
    await it_.until(() => it_.messages(threadId).filter((said) => said.author === 'brahma' && said.state === 'done').length === 2);
    expect(it_.core.store.memory().map((note) => note.text)).toEqual(['Prefers oak']);
    expect(brain.asks.at(-1)!.system).toContain('- Prefers oak');
  });

  it('can still be asked about the reports afterwards', async () => {
    it_.api.changeSettings({ mode: 'go' });
    const threadId = await ask('Find me a desk.');
    await it_.until(() => it_.mission()?.status === 'done');
    think = () => 'Muse said oak.';
    await ask('What did Muse say?', threadId);
    await it_.until(() => it_.messages(threadId).at(-1)?.text === 'Muse said oak.');
    const { messages, last } = brain.asks.at(-1)!;
    expect(last).toContain('Oak is strongest.');
    expect(messages.map((said) => said.role)).toEqual(['system', 'user', 'assistant', 'user']);
  });

  it('says what is wrong when the brain is down, instead of playing a demo', async () => {
    brain.close();
    const threadId = await ask('Hello?');
    const message = await it_.until(() => it_.messages(threadId).find((said) => said.state === 'failed'));
    expect(message).toMatchObject({ author: 'brahma', problem: { title: 'Thinker can’t be reached' } });
    expect(message.demo).toBeUndefined();
  });

  it('gives agents a copy of an attached file, and writes short text out for a model that cannot open it', async () => {
    it_.api.changeSettings({ mode: 'go' });
    const own = path.join(it_.root, 'downloads');
    await mkdir(own);
    await writeFile(path.join(own, 'wishes.txt'), 'At least 140 cm wide.');
    const threadId = (await it_.api.send({ channel: HEAD, text: 'Use my wishes.', attachments: [{ name: 'wishes.txt', path: path.join(own, 'wishes.txt') }] })).threadId;
    await it_.until(() => it_.mission()?.status === 'done');
    expect(brain.asks[0]!.last).toContain('At least 140 cm wide.');
    expect(muse.asks[0]!.last).toContain('At least 140 cm wide.');
    const copy = it_.messages(threadId)[0]!.attachments![0]!.path;
    expect(path.dirname(copy)).not.toBe(own);
    expect(await readFile(copy, 'utf8')).toBe('At least 140 cm wide.');
    await it_.api.deleteThread(threadId);
    await expect(readFile(copy)).rejects.toThrow();
  });

  it('forgets a deleted conversation even while an agent is still writing', async () => {
    it_.api.changeSettings({ mode: 'go' });
    let release = () => undefined as void;
    analyse = () => new Promise((resolve) => (release = () => resolve('Oak.')));
    const threadId = await ask('Find me a desk.');
    await it_.until(() => muse.asks.length === 1 && it_.mission());
    await it_.api.deleteThread(threadId);
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(it_.core.missions.list()).toEqual([]);
    expect(it_.core.threads.list().some((thread) => thread.id === threadId)).toBe(false);
  });

  it('writes a skill from finished work, and saves it only when its owner does', async () => {
    it_.api.changeSettings({ mode: 'go' });
    const threadId = await ask('Find me a desk.');
    await it_.until(() => it_.mission()?.status === 'done');
    think = () => '```markdown\n---\nname: choose-furniture\ndescription: Chooses furniture.\n---\nMeasure first.\n```';
    it_.api.learnSkill(it_.mission()!.id);
    const { skillDraft } = await it_.until(() => it_.messages(threadId).find((said) => said.skillDraft));
    expect(it_.core.skills.find('choose-furniture')).toBeUndefined();
    await it_.api.saveSkill(skillDraft!);
    expect(it_.core.skills.find('choose-furniture')).toMatchObject({ enabled: true, source: 'brahma' });
  });
});

describe('before anything is connected', () => {
  it('plays a task through and says at every turn that it is a demo', async () => {
    const it_ = await home();
    const { threadId } = await it_.api.send({ channel: HEAD, text: 'Compare desks and write a brief.' });
    const mission = await it_.until(() => it_.mission());
    expect(mission).toMatchObject({ demo: true, status: 'proposed' });
    await it_.until(() => it_.messages(threadId).at(-1)?.state === 'done');
    await it_.api.send({ channel: HEAD, threadId, text: 'Yes' });
    await it_.until(() => it_.mission()?.status === 'done', 15_000);
    const said = it_.messages(threadId).filter((message) => message.author === 'brahma');
    expect(said[0]!.demo).toBe(true);
    expect(said.at(-1)).toMatchObject({ demo: true, digest: true });
    for (const step of it_.mission()!.steps) {
      expect(it_.messages(step.threadId!).at(-1)).toMatchObject({ demo: true, state: 'done' });
      expect(step.report).toContain('Nothing was really done');
    }
    await it_.close();
  }, 20_000);
});

describe('a hand-off', () => {
  it('waits for the answer to be brought back', async () => {
    const brain = new Service((ask) =>
      ask.last.includes('All the work on') ? 'Your week is clear.' : plan([{ agent: 'claude-duet', title: 'Look at the week', brief: 'What is on this week?' }]),
    );
    const it_ = await home();
    await it_.api.connectAgent('claude', { kind: 'openai', baseUrl: await brain.open() }, 'key');
    await it_.api.connectAgent('claude-duet', { kind: 'handoff' });
    it_.api.changeSettings({ mode: 'go' });
    await it_.api.send({ channel: HEAD, text: 'How does my week look?' });
    const step = await it_.until(() => it_.mission()?.steps[0]?.status === 'needs-you' && it_.mission()!.steps[0]);
    expect(step.handoffUrl).toBe('https://claude.ai/duet');
    expect(it_.messages(step.threadId!)[0]).toMatchObject({ fromHead: true, handoffUrl: 'https://claude.ai/duet' });
    it_.api.pasteReply(step.threadId!, 'Two meetings on Tuesday.');
    await it_.until(() => it_.mission()?.status === 'done');
    expect(brain.asks.at(-1)!.last).toContain('Two meetings on Tuesday.');
    brain.close();
    await it_.close();
  });
});

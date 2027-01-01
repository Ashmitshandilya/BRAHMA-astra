import { MuseClient } from '@muse-code/sdk';
import { spawn } from 'cross-spawn';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { ActivityKind, AgentQuestion, Health, ModelInfo } from '@shared/types';
import { capture, findProgram } from '../programs';
import { asTranscript, type Connector, type Job, type JobResult, type Link, oneLine, Trouble } from './connector';

/* Muse through the owner's own Muse Code command, using Meta's official SDK. */

const CLIENT = { name: 'brahma', version: '1.0.0' };

const notInstalled = () =>
  new Trouble({
    title: 'Muse Code isn’t installed on this PC',
    fix: 'Open the connection panel for the two steps that set it up.',
    action: 'connect',
  });

async function open(link: Link, folder: string): Promise<MuseClient> {
  const program = await findProgram(link.connection.command || link.option.command || 'muse');
  if (!program) throw notInstalled();
  return MuseClient.spawn({
    museBin: program,
    args: ['serve'],
    cwd: folder,
    clientInfo: CLIENT,
    spawnFn: spawn,
    shutdownTimeoutMs: 3000,
  });
}

function explain(text: string): Trouble {
  if (/log ?in|sign ?in|auth|credential|401/i.test(text)) {
    return new Trouble({ title: 'Muse Code is signed out', fix: 'Open a terminal, run “muse” and sign in, then try again.', action: 'connect' });
  }
  return new Trouble({ title: 'Muse Code stopped with an error', fix: oneLine(text, 300), action: 'retry' });
}

function describe(tool: string, args: string | undefined): { kind: ActivityKind; label: string; detail?: string } {
  let input: Record<string, unknown> = {};
  try {
    input = JSON.parse(args ?? '{}') as typeof input;
  } catch {
    // Muse is still writing the arguments.
  }
  const text = (...keys: string[]) => String(keys.map((key) => input[key]).find((value) => typeof value === 'string') ?? '');
  const file = path.basename(text('file_path', 'path'));
  if (/bash|shell|exec|command/i.test(tool)) {
    return { kind: 'run', label: oneLine(text('description') || 'Running a command', 80), detail: text('command') };
  }
  if (/search/i.test(tool) && text('query')) return { kind: 'web', label: `Searching for ${oneLine(text('query'), 60)}` };
  if (/fetch|browse|url/i.test(tool)) return { kind: 'web', label: `Reading ${oneLine(text('url'), 60)}` };
  if (/write|edit|patch/i.test(tool)) return { kind: 'edit', label: `Writing ${file || 'a file'}` };
  if (/read|grep|glob|list/i.test(tool)) return { kind: 'read', label: file ? `Reading ${file}` : 'Looking through files' };
  return { kind: 'tool', label: tool.replaceAll('_', ' ') };
}

type Session = Awaited<ReturnType<MuseClient['startSession']>>;
type ApprovalHandler = Parameters<Session['onApproval']>[0];

function answerApprovals(link: Link, job: Job): ApprovalHandler {
  return async (request) => {
    const { subject, availableChoices: choices } = request;
    const refuse = choices.find((choice) => choice.decision === 'denied') ?? choices.at(-1)!;
    if (job.thinkOnly || job.access === 'read') return { choiceId: refuse.choiceId };
    const answer = await job.ask({
      title: `${link.name} wants to ${subject.command ? 'run a command' : subject.path ? 'change a file' : `use ${request.toolName}`}`,
      ...(subject.path && !subject.command ? { file: subject.path } : { detail: subject.command ?? subject.host ?? subject.target }),
      options: choices.map((choice) => ({
        id: choice.choiceId,
        label: choice.label,
        tone: choice.decision.startsWith('denied') ? 'deny' : choice.decision === 'approved' ? 'allow' : 'always',
      })),
    });
    return { choiceId: answer.optionId ?? refuse.choiceId };
  };
}

async function answerQuestions(session: Session, link: Link, job: Job, answered: Set<string>): Promise<void> {
  for (const request of session.fold.pendingUserInputs()) {
    if (answered.has(request.userInputId)) continue;
    answered.add(request.userInputId);
    const { answers = {} } = await job.ask({
      title: `${link.name} has a question`,
      options: [],
      questions: request.questions.map(
        (q): AgentQuestion => ({
          question: q.question,
          header: q.header,
          options: q.options.map(({ label, description }) => ({ label, description })),
          multiple: false,
        }),
      ),
    });
    await session.answerUserInput(
      request.userInputId,
      request.questions.map((q) => {
        const answer = answers[q.question] ?? '';
        const offered = q.options.some((option) => option.label === answer);
        return { questionId: q.id, ...(offered ? { selectedLabel: answer } : { freeText: answer }) };
      }),
    );
  }
}

async function follow(session: Session, link: Link, job: Job, done: AbortSignal): Promise<void> {
  const answered = new Set<string>();
  let writing = '';
  for await (const { frame, item } of session.events({ signal: done })) {
    void answerQuestions(session, link, job, answered);
    if (!item) continue;
    if (frame.method === 'item/delta' && item.kind === 'agentMessage') {
      const { delta, field } = frame.params as { delta: string; field?: string };
      if (field && field !== 'text') continue;
      if (writing && writing !== item.itemId) job.on({ type: 'text', text: '\n\n' });
      writing = item.itemId;
      job.on({ type: 'text', text: delta });
    }
    if (item.kind !== 'toolCall' && item.kind !== 'subagent') continue;
    if (frame.method === 'item/delta') continue;
    const shown =
      item.kind === 'subagent'
        ? { kind: 'team' as const, label: `${item.role ?? 'Helper'}: ${oneLine(item.objective ?? '', 70)}` }
        : describe(item.tool ?? 'tool', item.args);
    const state = frame.method !== 'item/completed' ? 'running' : item.failureKind ? 'failed' : 'done';
    job.on({ type: 'activity', activity: { id: item.itemId, ...shown, state } });
  }
}

async function run(link: Link, job: Job): Promise<JobResult> {
  const client = await open(link, job.folder).catch((error: unknown) => {
    throw error instanceof Trouble ? error : explain(String(error));
  });
  const done = new AbortController();
  try {
    const onApproval = answerApprovals(link, job);
    const session = job.session
      ? await client.resumeSession({ sessionId: job.session, onApproval })
      : await client.startSession({
          workspaceRoot: job.folder,
          workspaceRoots: [job.folder, ...job.reads],
          config: { developerPrompt: job.system },
          approvalMode: job.thinkOnly || job.access === 'read' ? 'denyUnmatched' : job.access === 'edit' ? 'onRequest' : 'promptUnmatched',
          ...(link.connection.model && { modelId: link.connection.model }),
        });
    session.onApproval(onApproval);
    job.on({ type: 'session', id: session.sessionId });
    const following = follow(session, link, job, done.signal).catch(() => undefined);
    const prompt = job.session ? job.turns.at(-1)!.text : asTranscript(job.turns, link.name);
    const result = await session.run(prompt, { signal: job.signal });
    done.abort();
    await following;
    if (result.outcome.kind === 'completed' && result.outcome.params.terminal === 'failed') {
      throw explain(result.outcome.params.error?.message ?? 'The turn failed.');
    }
    const usage = result.usage && { input: result.usage.inputTokens, output: result.usage.outputTokens };
    return { report: result.finalText ?? '', usage };
  } catch (error) {
    if (job.signal.aborted) throw job.signal.reason;
    throw error instanceof Trouble ? error : explain(error instanceof Error ? error.message : String(error));
  } finally {
    done.abort();
    await client.close().catch(() => undefined);
  }
}

async function models(link: Link): Promise<ModelInfo[]> {
  const client = await open(link, tmpdir());
  try {
    const { models: list } = await client.listModels();
    return list.map((model) => ({ id: model.modelId, label: model.displayLabel, note: model.description ?? undefined }));
  } finally {
    await client.close().catch(() => undefined);
  }
}

async function check(link: Link): Promise<Health> {
  const program = await findProgram(link.connection.command || link.option.command || 'muse');
  if (!program) return { state: 'missing', detail: 'Muse Code isn’t installed on this PC.' };
  const { code, err } = await capture(program, ['--version'], 30_000);
  if (code !== 0) return { state: 'missing', detail: oneLine(err || 'Muse Code didn’t start.', 160) };
  return {
    state: 'ready',
    detail: 'Installed. Muse Code can’t be asked whether it is signed in, so the first message will tell.',
    billing: 'plan',
  };
}

export const museCode: Connector = { check, models, run };

import { Check, ChevronRight, CircleAlert, Copy, FileText, Globe, NotebookPen, Pencil, RotateCcw, ScrollText, Sparkles, Terminal, Users, Wrench } from 'lucide-react';
import { type CSSProperties, memo, type ReactNode } from 'react';
import type { Activity, ActivityKind, Message, Problem } from '@shared/types';
import { brahma } from '../bridge';
import { attempt, go, say, useAgent, useBrahma, useMission } from '../state';
import { Button, IconButton, useCopy } from '../ui/controls';
import { Elapsed } from '../ui/Elapsed';
import { Logo } from '../ui/Logo';
import { Medallion } from '../ui/Medallion';
import { Prose } from '../ui/Prose';
import { clock, count } from '../words';
import { Handoff } from './Handoff';
import { Plan } from './Plan';
import { SkillDraft } from './SkillDraft';

interface Props {
  message: Message;
  /** The last thing said in its conversation. Only there do the next moves still make sense. */
  latest: boolean;
  /** True when the same voice spoke just before. */
  follows: boolean;
}

export const Said = memo(function Said({ message, latest, follows }: Props) {
  if (message.author === 'owner') return <Mine message={message} latest={latest} />;
  if (message.fromHead) return <Brief message={message} />;
  return <Theirs message={message} latest={latest} follows={follows} />;
});

function Mine({ message, latest }: { message: Message; latest: boolean }) {
  return (
    <article className="mine">
      {message.attachments && (
        <ul className="files">
          {message.attachments.map((file) => (
            <li key={file.path}>
              <FileText size={15} />
              <span>{file.name}</span>
            </li>
          ))}
        </ul>
      )}
      <p title={clock(message.at)}>{message.text}</p>
      {latest && message.handoffUrl && <Handoff threadId={message.threadId} text={message.text} url={message.handoffUrl} />}
    </article>
  );
}

/** What Brahma wrote to an agent. Long, so only its start is shown until someone wants it all. */
function Brief({ message }: { message: Message }) {
  const waiting = useBrahma((state) =>
    state.missions.some(({ steps }) => steps.some((step) => step.threadId === message.threadId && step.status === 'needs-you')),
  );
  return (
    <article className="brief">
      <details>
        <summary>
          <Logo size={20} />
          <span>Brahma’s brief</span>
          <ChevronRight size={16} className="turns" />
        </summary>
        <Prose text={message.text} />
      </details>
      {waiting && message.handoffUrl && <Handoff threadId={message.threadId} text={message.text} url={message.handoffUrl} />}
    </article>
  );
}

function Theirs({ message, latest, follows }: Props) {
  const agent = useAgent(message.author);
  const streaming = message.state === 'streaming';
  const { missionId, digest, text, activity, problem, moves, remembered, skillDraft } = message;
  return (
    <article className="theirs" data-follows={follows} style={{ '--hue': agent?.hue ?? '#f6a9c4' } as CSSProperties}>
      <span className="voice-of">{message.author === 'brahma' ? <Logo size={26} /> : agent && <Medallion agent={agent} size={28} />}</span>
      <div className="said">
        {digest && missionId && <ReadUp missionId={missionId} />}
        {activity && activity.length > 0 && <Work activity={activity} live={streaming} />}
        {text ? <Prose text={text} live={streaming} /> : streaming && <Thinking message={message} />}
        {problem && <Trouble problem={problem} message={message} latest={latest} />}
        {message.state === 'stopped' && <p className="aside">Stopped.</p>}
        {message.author === 'brahma' && missionId && !digest && skillDraft === undefined && <Plan missionId={missionId} />}
        {skillDraft && <SkillDraft text={skillDraft} />}
        {remembered && remembered.length > 0 && <Remembered notes={remembered} />}
        {latest && moves && moves.length > 0 && (
          <div className="moves">
            {moves.map((move) => (
              <Button key={move.label} onClick={() => void say(message.threadId, move.say)}>
                {move.label}
              </Button>
            ))}
          </div>
        )}
        {!streaming && <Foot message={message} latest={latest} />}
      </div>
    </article>
  );
}

function Thinking({ message }: { message: Message }) {
  const name = useAgent(message.author)?.name;
  const words = message.digest ? 'Reading the reports' : message.skillDraft !== undefined ? 'Writing the skill' : name ? `${name} is working` : 'Thinking';
  return (
    <p className="thinking">
      <span>{words}</span>
      <Elapsed since={message.at} />
    </p>
  );
}

const ICONS: Record<ActivityKind, ReactNode> = {
  read: <ScrollText />,
  edit: <Pencil />,
  run: <Terminal />,
  web: <Globe />,
  team: <Users />,
  plan: <NotebookPen />,
  skill: <Sparkles />,
  tool: <Wrench />,
};

const SUMS: Record<ActivityKind, (n: number) => string> = {
  read: (n) => `read ${count(n, 'file')}`,
  edit: (n) => `made ${count(n, 'change')}`,
  run: (n) => `ran ${count(n, 'command')}`,
  web: (n) => `looked on the web ${n === 1 ? 'once' : `${n} times`}`,
  team: (n) => `asked its team ${n === 1 ? 'once' : `${n} times`}`,
  plan: () => 'planned its work',
  skill: (n) => `used ${count(n, 'skill')}`,
  tool: (n) => `used ${count(n, 'tool')}`,
};

function sumUp(activity: Activity[]): string {
  const kinds = [...new Set(activity.map(({ kind }) => kind))];
  const words = kinds.map((kind) => SUMS[kind](activity.filter((entry) => entry.kind === kind).length)).join(', ');
  return words[0]!.toUpperCase() + words.slice(1);
}

/** What an agent did on the way: one live line while it works, and a list to open afterwards. */
function Work({ activity, live }: { activity: Activity[]; live: boolean }) {
  const current = activity.at(-1)!;
  return (
    <details className="work" data-live={live}>
      <summary>
        <span className="work-icon">{live ? ICONS[current.kind] : <Check />}</span>
        <span className="work-line" key={live ? current.id : 'sum'}>
          {live ? current.label : sumUp(activity)}
        </span>
        <ChevronRight size={15} className="turns" />
      </summary>
      <ol>
        {activity.map((entry) => (
          <li key={entry.id} data-state={entry.state}>
            <span className="work-icon">{entry.state === 'failed' ? <CircleAlert /> : ICONS[entry.kind]}</span>
            <span>
              {entry.label}
              {entry.detail && <code>{entry.detail}</code>}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Trouble({ problem, message, latest }: { problem: Problem; message: Message; latest: boolean }) {
  const brainAgent = useBrahma((state) => state.brain.agentId);
  const { action } = problem;
  // Reports can be read again at any time. An older question has been overtaken by what was said since.
  const again = latest || message.digest || message.skillDraft !== undefined;
  const mend = () => {
    if (action === 'brain') go({ page: 'settings' });
    else useBrahma.setState({ tending: message.author === 'brahma' ? brainAgent || 'claude' : message.author });
  };
  return (
    <div className="trouble">
      <b>{problem.title}</b>
      <p>{problem.fix}</p>
      <div className="row">
        {action && action !== 'retry' && (
          <Button onClick={mend}>{action === 'brain' ? 'Choose another brain' : 'Open its connection'}</Button>
        )}
        {again && <Button onClick={() => void attempt(brahma.retry(message.id))}>Try again</Button>}
      </div>
    </div>
  );
}

/** The agents whose reports Brahma just read. Each one opens. */
function ReadUp({ missionId }: { missionId: string }) {
  const mission = useMission(missionId);
  const agents = useBrahma((state) => state.agents);
  const reports = mission?.steps.filter(({ report }) => report) ?? [];
  if (reports.length === 0) return null;
  return (
    <div className="read-up">
      <span>{count(reports.length, 'report')}</span>
      {reports.map((step) => {
        const agent = agents.find(({ id }) => id === step.agentId);
        return (
          agent && (
            <button key={step.id} type="button" data-tip={`${agent.name}: ${step.title}`} onClick={() => useBrahma.setState({ reading: { missionId, stepId: step.id } })}>
              <Medallion agent={agent} size={26} />
              <span>{agent.name}</span>
            </button>
          )
        );
      })}
    </div>
  );
}

function Remembered({ notes }: { notes: string[] }) {
  const memory = useBrahma((state) => state.memory);
  return (
    <ul className="remembered">
      {notes.map((text) => {
        const note = memory.find((one) => one.text === text);
        return (
          <li key={text} data-gone={!note}>
            <NotebookPen size={15} />
            <span>{note ? `Noted: ${text}` : `Forgotten: ${text}`}</span>
            {note && (
              <button type="button" className="link" onClick={() => void attempt(brahma.forget(note.id))}>
                Forget it
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Foot({ message, latest }: { message: Message; latest: boolean }) {
  const [copied, copy] = useCopy();
  const { text, demo, model, usage, state, at } = message;
  const facts = [clock(at), model, usage && `${(usage.input + usage.output).toLocaleString()} tokens`, usage?.costUsd && `$${usage.costUsd.toFixed(usage.costUsd < 0.1 ? 3 : 2)}`];
  return (
    <footer className="foot" data-latest={latest}>
      {demo && <span className="demo">Demo</span>}
      {text && (
        <IconButton label={copied ? 'Copied' : 'Copy'} onClick={() => copy(text)}>
          {copied ? <Check size={15} /> : <Copy size={15} />}
        </IconButton>
      )}
      {latest && state !== 'failed' && (
        <IconButton label="Answer again" onClick={() => void attempt(brahma.retry(message.id))}>
          <RotateCcw size={15} />
        </IconButton>
      )}
      <small>{facts.filter(Boolean).join(', ')}</small>
    </footer>
  );
}

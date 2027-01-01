import { Check, ChevronRight, FileText, FolderOpen, Minus, Play, RotateCcw, SkipForward, Sparkles, Trash2, UserRoundPen } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import type { Agent, Mission, Step } from '@shared/types';
import { brahma } from '../bridge';
import { attempt, go, useAgent, useBrahma, useMission } from '../state';
import { Button, IconButton } from '../ui/controls';
import { Elapsed } from '../ui/Elapsed';
import { type Glow, Medallion } from '../ui/Medallion';
import { Item, Menu } from '../ui/Menu';
import { count, lasting, list, standing, titled } from '../words';
import { Handoff } from './Handoff';

/** A task as it moves: who does what, how far they are, and whatever needs a decision. */
export function Plan({ missionId }: { missionId: string }) {
  const mission = useMission(missionId);
  const [editing, setEditing] = useState(false);
  if (!mission) return null;
  const { status } = mission;
  const untouched = status === 'stopped' && mission.steps.every((step) => !step.startedAt);
  return (
    <section className="plan" data-status={status} aria-label={mission.title}>
      <header>
        <h3>{mission.title}</h3>
        <span className="plan-standing">
          <i className="lamp" />
          {standing(mission)}
        </span>
      </header>
      {editing && status === 'proposed' ? (
        <Editor mission={mission} onDone={() => setEditing(false)} />
      ) : (
        <>
          <ol className="steps">
            {mission.steps.map((step) => (
              <StepRow key={step.id} step={step} mission={mission} />
            ))}
          </ol>
          <div className="row">
            {status === 'proposed' && (
              <>
                <Button look="main" icon={<Play size={15} fill="currentColor" />} onClick={() => void attempt(brahma.startMission(mission.id))}>
                  Go ahead
                </Button>
                <Button onClick={() => setEditing(true)}>Change the plan</Button>
                <Button look="plain" onClick={() => void attempt(brahma.stopMission(mission.id))}>
                  Not now
                </Button>
              </>
            )}
            {(status === 'working' || status === 'stuck') && <Button onClick={() => void attempt(brahma.stopMission(mission.id))}>Stop the task</Button>}
            {status === 'stopped' && (
              <Button icon={untouched ? <Play size={15} /> : <RotateCcw size={15} />} onClick={() => void attempt(brahma.resumeMission(mission.id))}>
                {untouched ? 'Start it after all' : 'Pick it up again'}
              </Button>
            )}
            {status === 'done' && !mission.demo && (
              <Button icon={<Sparkles size={15} />} onClick={() => void attempt(brahma.learnSkill(mission.id))}>
                Keep this as a skill
              </Button>
            )}
          </div>
          {status === 'done' && !mission.demo && <Results mission={mission} />}
        </>
      )}
    </section>
  );
}

const GLOW: Record<Step['status'], Glow> = {
  waiting: 'off',
  working: 'working',
  'needs-you': 'needs-you',
  reported: 'ready',
  failed: 'off',
  skipped: 'off',
  stopped: 'off',
};

function StepRow({ step, mission }: { step: Step; mission: Mission }) {
  const agents = useBrahma((state) => state.agents);
  const agent = agents.find(({ id }) => id === step.agentId);
  const { status, threadId } = step;
  const reads = step.dependsOn
    .map((id) => mission.steps.find((other) => other.id === id)?.agentId)
    .map((id) => agents.find((other) => other.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  return (
    <li className="step" data-status={status} style={{ '--hue': agent?.hue } as CSSProperties}>
      {agent && <Medallion agent={agent} size={36} glow={mission.status === 'proposed' ? 'ready' : GLOW[status]} />}
      <div className="step-words">
        <p>
          <b>{agent?.name ?? step.agentId}</b> {step.title}
        </p>
        <StepLine step={step} reads={[...new Set(reads)]} />
        {status === 'failed' && <Mend step={step} mission={mission} agents={agents} />}
        {status === 'needs-you' && step.handoffUrl && threadId && <StepHandoff threadId={threadId} url={step.handoffUrl} />}
      </div>
      <div className="step-end">
        {step.report && (
          <button type="button" className="link" onClick={() => useBrahma.setState({ reading: { missionId: mission.id, stepId: step.id } })}>
            Read report
          </button>
        )}
        {status === 'working' && threadId && (
          <IconButton label="Watch it work" onClick={() => go({ page: 'agent', id: step.agentId, threadId })}>
            <ChevronRight size={17} />
          </IconButton>
        )}
      </div>
    </li>
  );
}

function StepLine({ step, reads }: { step: Step; reads: string[] }) {
  const doing = useBrahma((state) => state.doing[step.threadId ?? '']);
  const { status, startedAt, endedAt, problem, why, skills = [] } = step;
  if (status === 'working') {
    return (
      <small className="alive">
        <span key={doing}>{doing ?? 'Working on it'}</span> {startedAt && <Elapsed since={startedAt} />}
      </small>
    );
  }
  if (status === 'reported') {
    return (
      <small className="good">
        <Check size={14} /> Reported{startedAt && endedAt ? ` after ${lasting(endedAt - startedAt)}` : ''}
      </small>
    );
  }
  if (status === 'failed') return <small className="bad">{[problem?.title, problem?.fix].filter(Boolean).join('. ')}</small>;
  if (status === 'needs-you') return <small className="wants">Needs a hand from you</small>;
  if (status === 'skipped' || status === 'stopped') {
    return (
      <small>
        <Minus size={14} /> {status === 'skipped' ? 'Skipped' : 'Stopped'}
      </small>
    );
  }
  const after = reads.length ? `Starts when ${list(reads)} ${reads.length > 1 ? 'have' : 'has'} reported` : undefined;
  const way = skills.length ? `Uses the skill ${list(skills.map((name) => `“${titled(name)}”`))}` : undefined;
  return <small>{[why, after, way].filter(Boolean).join('. ')}</small>;
}

/** What can be done about a step that failed. */
function Mend({ step, mission, agents }: { step: Step; mission: Mission; agents: Agent[] }) {
  const others = agents.filter((agent) => agent.id !== step.agentId && agent.health.state === 'ready');
  return (
    <div className="row">
      <Button icon={<RotateCcw size={15} />} onClick={() => void attempt(brahma.retryStep(mission.id, step.id))}>
        Try again
      </Button>
      {step.problem?.action === 'connect' && (
        <Button onClick={() => useBrahma.setState({ tending: step.agentId })}>Open its connection</Button>
      )}
      {others.length > 0 && (
        <Menu label="Give it to another agent" className="button" face={<><UserRoundPen size={15} /> Give it to…</>}>
          {others.map((agent) => (
            <Item key={agent.id} icon={<Medallion agent={agent} size={26} />} title={agent.name} note={agent.role} onChoose={() => void attempt(brahma.retryStep(mission.id, step.id, agent.id))} />
          ))}
        </Menu>
      )}
      <Button look="plain" icon={<SkipForward size={15} />} onClick={() => void attempt(brahma.skipStep(mission.id, step.id))}>
        Skip it
      </Button>
    </div>
  );
}

/** The hand-off of a step, right where the plan is. The brief lives in the agent's own channel. */
function StepHandoff({ threadId, url }: { threadId: string; url: string }) {
  const [brief, setBrief] = useState<string>();
  useEffect(() => {
    void attempt(brahma.openThread(threadId)).then((said) => setBrief(said?.find(({ fromHead }) => fromHead)?.text));
  }, [threadId]);
  return brief ? <Handoff threadId={threadId} text={brief} url={url} /> : null;
}

/** What the agents made. */
function Results({ mission }: { mission: Mission }) {
  const [files, setFiles] = useState<string[]>([]);
  const { id, folder, endedAt } = mission;
  useEffect(() => {
    void attempt(brahma.missionFiles(id)).then((found) => setFiles(found ?? []));
  }, [id, endedAt]);
  if (files.length === 0) return null;
  return (
    <div className="results">
      <p>{count(files.length, 'file')} made</p>
      <ul className="files">
        {files.slice(0, 5).map((file) => (
          <li key={file}>
            <FileText size={15} />
            <button type="button" title={`Show ${file} in its folder`} onClick={() => void attempt(brahma.openPath(`${folder}/${file}`))}>
              {file}
            </button>
          </li>
        ))}
      </ul>
      <Button look="plain" icon={<FolderOpen size={16} />} onClick={() => void attempt(brahma.openPath(folder))}>
        Open the folder
      </Button>
    </div>
  );
}

/** The plan, open for changes before anyone starts. */
function Editor({ mission, onDone }: { mission: Mission; onDone: () => void }) {
  const [steps, setSteps] = useState(mission.steps);
  const edit = (id: string, change: Partial<Step>) => setSteps((now) => now.map((step) => (step.id === id ? { ...step, ...change } : step)));
  const save = async () => {
    const changes = steps.map(({ id, agentId, title, brief }) => ({ id, agentId, title, brief }));
    await attempt(brahma.changeSteps(mission.id, changes));
    onDone();
  };
  return (
    <div className="plan-editor">
      {steps.map((step) => (
        <fieldset key={step.id}>
          <div className="row">
            <AgentChoice chosen={step.agentId} demo={mission.demo} onChoose={(agentId) => edit(step.id, { agentId })} />
            <input className="field" aria-label="What gets done" value={step.title} onChange={(event) => edit(step.id, { title: event.target.value })} />
            <IconButton label="Take this step out" onClick={() => setSteps((now) => now.filter(({ id }) => id !== step.id))}>
              <Trash2 size={16} />
            </IconButton>
          </div>
          <textarea className="field" aria-label="The brief" rows={5} value={step.brief} onChange={(event) => edit(step.id, { brief: event.target.value })} />
        </fieldset>
      ))}
      <div className="row">
        <Button look="main" onClick={() => void save()}>
          {steps.length ? 'Save the plan' : 'Drop the plan'}
        </Button>
        <Button look="plain" onClick={onDone}>
          Leave it as it was
        </Button>
      </div>
    </div>
  );
}

function AgentChoice({ chosen, demo, onChoose }: { chosen: string; demo: boolean; onChoose: (id: string) => void }) {
  const agent = useAgent(chosen);
  const agents = useBrahma((state) => state.agents);
  const able = agents.filter((one) => one.id === chosen || demo || one.health.state === 'ready');
  return (
    <Menu label="Who does it" side="below" className="agent-choice" face={<>{agent && <Medallion agent={agent} size={26} />} {agent?.name}</>}>
      {able.map((one) => (
        <Item key={one.id} icon={<Medallion agent={one} size={26} />} title={one.name} note={one.role} chosen={one.id === chosen} onChoose={() => onChoose(one.id)} />
      ))}
    </Menu>
  );
}

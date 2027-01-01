import { KeyRound, PlugZap, SlidersHorizontal } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Agent } from '@shared/types';
import { Composer } from '../Composer';
import { brahma } from '../bridge';
import { Approvals } from '../hub/Approvals';
import { Conversation } from '../hub/Conversation';
import { useBusy, useDockHeight } from '../hub/Hub';
import { attempt, go, type Place, tend, useAgent, useMission, useThread } from '../state';
import { ThreadBar } from '../ThreadBar';
import { Button } from '../ui/controls';
import { Logo } from '../ui/Logo';
import { BILLING, condition } from '../words';
import { keyWay } from './KeyField';

/** One agent's own channel, under its star. */
export function AgentPage({ place }: { place: Extract<Place, { page: 'agent' }> }) {
  const { id, threadId } = place;
  const agent = useAgent(id);
  const [dock, height] = useDockHeight();
  const busy = useBusy(threadId);
  if (!agent) return null;
  return (
    <section
      className="agent-page"
      data-talking={Boolean(threadId)}
      style={{ '--dock': `${height}px`, '--hue': agent.hue } as CSSProperties}
      aria-label={agent.name}
    >
      {threadId && (
        <div className="talk">
          <Conversation key={threadId} threadId={threadId} />
        </div>
      )}
      <Above agent={agent} threadId={threadId} />
      <ThreadBar place={place} />
      <div className="dock" ref={dock}>
        <Approvals />
        <Composer place={place} busy={busy} />
      </div>
    </section>
  );
}

/** Who this is and how it is doing. Its sign floats above, on the star itself. */
function Above({ agent, threadId }: { agent: Agent; threadId?: string }) {
  const { connection, health, options, found, onBench } = agent;
  const mission = useMission(useThread(threadId)?.missionId);
  const option = options.find(({ kind }) => kind === connection?.kind);
  const withKey = !connection && options.length > 1 ? keyWay(agent) : undefined;
  const ready = health.state === 'ready';
  return (
    <header className="above">
      <h1>{agent.name}</h1>
      <p className="above-line" data-state={health.state}>
        <i className="lamp" />
        {ready ? [onBench ? 'On the bench' : agent.role, option?.label, connection?.model].filter(Boolean).join(', ') : condition(agent)}
      </p>
      {!threadId && (
        <>
          <p className="blurb">{agent.blurb}</p>
          {!connection && found && (
            <p className="blurb">
              {options.find(({ kind }) => kind === found)?.label} is signed in and ready. {BILLING[options.find(({ kind }) => kind === found)!.billing]}.
            </p>
          )}
          {connection && !ready && health.state !== 'checking' && <p className="blurb">{health.detail}</p>}
        </>
      )}
      <div className="row">
        {mission && (
          <Button look="plain" icon={<Logo size={18} />} onClick={() => go({ page: 'hub', threadId: mission.threadId })}>
            {mission.title}
          </Button>
        )}
        {!connection && found ? (
          <Button look="main" icon={<PlugZap size={16} />} onClick={() => void attempt(brahma.connectAgent(agent.id, { kind: found }))}>
            Use it
          </Button>
        ) : (
          !ready && health.state !== 'checking' && (
            <Button look="main" icon={<PlugZap size={16} />} onClick={() => tend(agent.id)}>
              {connection ? 'Mend the connection' : `Connect ${agent.name}`}
            </Button>
          )
        )}
        {withKey && (
          <Button icon={<KeyRound size={16} />} onClick={() => tend(agent.id, withKey.kind)}>
            Use an API key
          </Button>
        )}
        <Button look="plain" icon={<SlidersHorizontal size={16} />} onClick={() => tend(agent.id)}>
          Setup
        </Button>
      </div>
    </header>
  );
}

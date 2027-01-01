import { type CSSProperties, useState } from 'react';
import type { ConnectionKind, ConnectionOption } from '@shared/types';
import { brahma } from '../bridge';
import { connect, useBrahma } from '../state';
import { Button } from '../ui/controls';
import { Medallion } from '../ui/Medallion';
import { type Candidate, KeyField, keyWay } from './KeyField';

const WITHOUT: Partial<Record<ConnectionKind, string>> = {
  handoff: 'Works by hand-off. It can’t take a key yet.',
  ollama: 'Runs on your own hardware and needs no key.',
  acp: 'Uses the sign-in in its own program.',
};

/** Every agent's place for its own key, and the AIs that only need one to join. */
export function ApiKeys() {
  const agents = useBrahma((state) => state.agents);
  const catalog = useBrahma((state) => state.catalog);
  const waiting = catalog.filter((def) => def.name && keyWay(def) && !agents.some(({ id }) => id === def.id));
  return (
    <ul className="keys">
      {[...agents, ...waiting].map((agent) => (
        <KeyRow key={agent.id} agent={agent} option={keyWay(agent)} />
      ))}
    </ul>
  );
}

function KeyRow({ agent, option }: { agent: Candidate; option?: ConnectionOption }) {
  const { name, hue, options, connection, health, keyEnd } = agent;
  const [typed, setTyped] = useState<string>();
  const [busy, setBusy] = useState(false);
  const inUse = connection !== undefined && connection.kind === option?.kind;
  const other = inUse ? undefined : options.find(({ kind }) => kind === connection?.kind);

  const save = async () => {
    if (busy || !option || (!typed && keyEnd === undefined)) return;
    setBusy(true);
    const now = await connect(agent, { ...(inUse && connection), kind: option.kind }, typed);
    setBusy(false);
    if (now) setTyped(undefined);
  };
  return (
    <li style={{ '--hue': hue } as CSSProperties}>
      <Medallion agent={agent} size={42} glow={health?.state === 'ready' ? 'ready' : 'off'} />
      <div className="key-words">
        <b>{name}</b>
        {!option ? (
          <small>{WITHOUT[options[0]!.kind]}</small>
        ) : keyEnd === undefined ? (
          <small>
            {option.label}.{' '}
            {option.keyUrl && (
              <button type="button" className="link" onClick={() => void brahma.openLink(option.keyUrl!)}>
                Get one
              </button>
            )}
          </small>
        ) : (
          <small className="health" data-state={inUse ? health?.state : undefined}>
            <i className="lamp" /> {!inUse ? 'Saved, not in use' : health?.state === 'ready' ? 'In use' : health?.detail}
          </small>
        )}
      </div>
      {option && <KeyField agent={agent} typed={typed} onType={setTyped} onEnter={() => void save()} />}
      {option && (typed || (keyEnd !== undefined && !inUse)) && (
        <Button look={typed ? 'main' : 'soft'} disabled={busy} onClick={() => void save()}>
          {busy ? 'Checking…' : typed ? 'Save' : 'Use it'}
        </Button>
      )}
      {typed && other && (
        <p>
          {name} works through “{other.label}” now. With this key it is billed per use instead.
        </p>
      )}
    </li>
  );
}

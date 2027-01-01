import { ArrowRight } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import type { AgentDef } from '@shared/types';
import { brahma } from '../bridge';
import { attempt, go, tend, useBrahma, visit } from '../state';
import { Button, Choice } from '../ui/controls';
import { Medallion } from '../ui/Medallion';
import { BILLING } from '../words';
import { ApiKeys } from './ApiKeys';

const isBlank = (def: AgentDef) => def.name === '';
const HUES = ['#f2a7d8', '#9fe0a8', '#ffd08a', '#9ad5ff', '#c9b2ff', '#ffab9a'];

/** Brings an agent in and opens its setup. */
async function bringIn(def: AgentDef): Promise<void> {
  const agent = await attempt(brahma.addAgent(def));
  if (!agent) return;
  visit(agent.id);
  tend(agent.id);
}

/** More AIs to work with, and the place for everyone's API key. */
export function AddAgent({ keys = false }: { keys?: boolean }) {
  const [blank, setBlank] = useState<string>();
  return (
    <div className="page">
      <h1>{keys ? 'API keys' : 'Add an AI'}</h1>
      <p className="lead">
        {keys
          ? 'With a key, an AI works without a sign-in, and its provider bills you for what it uses. Keys stay on this PC, locked with your Windows sign-in.'
          : 'Each one gets its own channel and its own star, and Brahma can give it work.'}
      </p>
      <Choice
        label="What to add"
        value={keys ? 'keys' : 'ais'}
        options={[
          { value: 'ais', label: 'AIs' },
          { value: 'keys', label: 'API keys' },
        ]}
        onChange={(tab) => go({ page: 'add', keys: tab === 'keys' })}
      />
      {keys ? (
        <>
          <ApiKeys />
          <p>
            A key for something else?{' '}
            <button
              type="button"
              className="link"
              onClick={() => {
                setBlank('custom-service');
                go({ page: 'add' });
              }}
            >
              Add it with its address
            </button>
          </p>
        </>
      ) : (
        <Registry blank={blank} onBlank={setBlank} />
      )}
    </div>
  );
}

/** The plug-ins. A blank one takes anything that isn't on the list. */
function Registry({ blank, onBlank }: { blank?: string; onBlank: (id: string | undefined) => void }) {
  const catalog = useBrahma((state) => state.catalog);
  const agents = useBrahma((state) => state.agents);
  const here = new Set(agents.map(({ id }) => id));
  const ready = catalog.filter((def) => !isBlank(def) && !here.has(def.id));
  return (
    <>
      <ul className="registry">
        {ready.map((def) => (
          <li key={def.id} style={{ '--hue': def.hue } as CSSProperties}>
            <button type="button" onClick={() => void bringIn(def)}>
              <Medallion agent={def} size={46} />
              <span>
                <b>{def.name}</b>
                <span>{def.blurb}</span>
              </span>
              <em data-cost={def.options[0]!.billing}>{BILLING[def.options[0]!.billing]}</em>
              <ArrowRight size={18} className="arrow" />
            </button>
          </li>
        ))}
      </ul>
      <h2>Something else</h2>
      <ul className="registry">
        {catalog.filter(isBlank).map((def) => {
          const service = def.options[0]!.kind === 'openai';
          const open = blank === def.id;
          return (
            <li key={def.id}>
              <button type="button" aria-expanded={open} onClick={() => onBlank(open ? undefined : def.id)}>
                <Medallion agent={{ ...def, name: service ? 'S' : 'P' }} size={46} />
                <span>
                  <b>{service ? 'A service or local server' : 'A program on this PC'}</b>
                  <span>{def.blurb}</span>
                </span>
                <ArrowRight size={18} className="arrow" />
              </button>
              {open && <Blank def={def} service={service} taken={here} />}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Everything Brahma has to know about an agent that isn't in the registry. */
function Blank({ def, service, taken }: { def: AgentDef; service: boolean; taken: Set<string> }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [strengths, setStrengths] = useState('');
  const [where, setWhere] = useState('');
  const id = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  const add = () => {
    const [command, ...args] = where.match(/"[^"]+"|\S+/g)?.map((part) => part.replace(/^"|"$/g, '')) ?? [];
    const option = { ...def.options[0]!, label: service ? 'Service' : 'Program on this PC', ...(service ? { baseUrl: where.trim() } : { command, args }) };
    void bringIn({ ...def, id, name: name.trim(), role: role.trim() || def.role, strengths: strengths.trim(), blurb: strengths.trim(), hue: HUES[taken.size % HUES.length]!, options: [option] });
  };
  return (
    <form
      className="blank"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <label className="labelled">
        Name
        <input className="field" autoFocus maxLength={24} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="labelled">
        Role
        <input className="field" maxLength={32} placeholder="Translator" value={role} onChange={(event) => setRole(event.target.value)} />
      </label>
      <label className="labelled wide">
        What it is good at
        <input className="field" placeholder="Brahma reads this when it decides who gets a step" value={strengths} onChange={(event) => setStrengths(event.target.value)} />
      </label>
      <label className="labelled wide">
        {service ? 'Address' : 'Command that starts it'}
        <input
          className="field"
          spellCheck={false}
          placeholder={service ? 'http://localhost:1234/v1' : 'my-agent --acp'}
          value={where}
          onChange={(event) => setWhere(event.target.value)}
        />
      </label>
      <Button look="main" type="submit" disabled={!id || taken.has(id) || !where.trim()}>
        Add {name.trim() || 'it'}
      </Button>
      {taken.has(id) && <small>That name is taken.</small>}
    </form>
  );
}

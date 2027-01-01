import { ArrowRight } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import type { AgentDef } from '@shared/types';
import { brahma } from '../bridge';
import { attempt, useBrahma, visit } from '../state';
import { Button } from '../ui/controls';
import { Medallion } from '../ui/Medallion';
import { BILLING } from '../words';

const isBlank = (def: AgentDef) => def.name === '';
const HUES = ['#f2a7d8', '#9fe0a8', '#ffd08a', '#9ad5ff', '#c9b2ff', '#ffab9a'];

/** Brings an agent in and opens its setup. */
async function bringIn(def: AgentDef): Promise<void> {
  const agent = await attempt(brahma.addAgent(def));
  if (!agent) return;
  visit(agent.id);
  useBrahma.setState({ tending: agent.id });
}

/** The plug-in registry: more AIs to work with. */
export function AddAgent() {
  const catalog = useBrahma((state) => state.catalog);
  const agents = useBrahma((state) => state.agents);
  const [blank, setBlank] = useState<AgentDef>();
  const here = new Set(agents.map(({ id }) => id));
  const ready = catalog.filter((def) => !isBlank(def) && !here.has(def.id));
  return (
    <div className="page">
      <h1>Add an AI</h1>
      <p className="lead">Each one gets its own channel and its own star, and Brahma can give it work.</p>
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
          const open = blank?.id === def.id;
          return (
            <li key={def.id}>
              <button type="button" aria-expanded={open} onClick={() => setBlank(open ? undefined : def)}>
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
    </div>
  );
}

/** Everything Brahma has to know about an agent that isn't in the registry. */
function Blank({ def, service, taken }: { def: AgentDef; service: boolean; taken: Set<string> }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [strengths, setStrengths] = useState('');
  const [where, setWhere] = useState('');
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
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

import { ArrowRight } from 'lucide-react';
import { motion } from 'motion/react';
import { type CSSProperties, useState } from 'react';
import type { Agent } from '@shared/types';
import { brahma } from './bridge';
import { attempt, useBrahma } from './state';
import { Button, Switch } from './ui/controls';
import { Logo } from './ui/Logo';
import { Medallion } from './ui/Medallion';
import { BILLING } from './words';

const arrive = { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.7, ease: [0.2, 0.7, 0.2, 1] as const } };

/** The first time Brahma opens: a bud, a name, and the AIs that are already on this PC. */
export function Intro({ onBloom }: { onBloom: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(useBrahma.getState().settings.ownerName);
  const begin = () => {
    setOpen(true);
    onBloom();
    void attempt(brahma.changeSettings({ ownerName: name.trim() }));
  };
  return <section className="intro">{open ? <Meet /> : <Hello name={name} onName={setName} onBegin={begin} />}</section>;
}

function Hello({ name, onName, onBegin }: { name: string; onName: (name: string) => void; onBegin: () => void }) {
  return (
    <motion.form
      {...arrive}
      onSubmit={(event) => {
        event.preventDefault();
        onBegin();
      }}
    >
      <Logo size={54} />
      <h1>This is Brahma</h1>
      <p>Give it a task. It decides which of your AIs does what, hands out the work, reads what comes back and tells you how to go on.</p>
      <div className="row">
        <label className="labelled">
          What should it call you?
          <input className="field" autoFocus maxLength={40} value={name} onChange={(event) => onName(event.target.value)} />
        </label>
        <Button look="main" type="submit">
          Begin <ArrowRight size={17} />
        </Button>
      </div>
    </motion.form>
  );
}

/** Shows the agents and offers to connect those that are signed in on this PC. */
function Meet() {
  const agents = useBrahma((state) => state.agents);
  const [left, setLeft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const found = agents.filter((agent) => agent.found && !agent.connection);
  const wanted = found.filter(({ id }) => !left.includes(id));

  const start = async () => {
    setBusy(true);
    await Promise.all(wanted.map((agent) => attempt(brahma.connectAgent(agent.id, { kind: agent.found! }))));
    await attempt(brahma.changeSettings({ introSeen: true }));
  };
  return (
    <motion.div {...arrive}>
      <h1>{found.length ? 'Already on this PC' : 'Meet your agents'}</h1>
      <p>
        {found.length
          ? 'Brahma found these signed in. It starts them for you and uses the plan you already have. It never sees your sign-in.'
          : 'None of them is connected yet. You can look around in demo mode, and connect the first one whenever you like, with a sign-in or an API key.'}
      </p>
      <ul className="meet">
        {(found.length ? found : agents).map((agent, i) => (
          <motion.li key={agent.id} {...arrive} transition={{ ...arrive.transition, delay: 0.15 + i * 0.07 }} style={{ '--hue': agent.hue } as CSSProperties}>
            <Medallion agent={agent} size={42} glow={wanted.includes(agent) ? 'ready' : 'off'} />
            <span>
              <b>{agent.name}</b>
              <small>{wayOf(agent) ?? agent.role}</small>
            </span>
            {agent.found && (
              <Switch on={!left.includes(agent.id)} label={`Use ${agent.name}`} onChange={(on) => setLeft((now) => (on ? now.filter((id) => id !== agent.id) : [...now, agent.id]))} />
            )}
          </motion.li>
        ))}
      </ul>
      <Button look="main" disabled={busy} onClick={() => void start()}>
        {wanted.length ? 'Use them' : 'Look around'} <ArrowRight size={17} />
      </Button>
    </motion.div>
  );
}

function wayOf({ found, options }: Agent): string | undefined {
  const option = options.find(({ kind }) => kind === found);
  return option && `${option.label}. ${BILLING[option.billing]}.`;
}

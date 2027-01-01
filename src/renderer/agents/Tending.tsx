import { Check, Copy, ExternalLink, FolderOpen, Plus, RefreshCw, Trash2, Unplug } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import type { Access, Agent, Connection, ConnectionKind, ConnectionOption, ModelInfo, SetupStep, TeamMember } from '@shared/types';
import { brahma } from '../bridge';
import { baseName } from '../Composer';
import { attempt, tell, useAgent, useBrahma } from '../state';
import { Button, Choice, Field, IconButton, Switch, useCopy } from '../ui/controls';
import { Medallion } from '../ui/Medallion';
import { Item, Menu } from '../ui/Menu';
import { ask } from '../ui/Question';
import { Sheet } from '../ui/Sheet';
import { BILLING } from '../words';

/** Agents that answer in words only have no use for a folder or for rules about files. */
const TEXT_ONLY = new Set<ConnectionKind>(['openai', 'ollama', 'handoff']);

/** One agent's setup: how Brahma reaches it, and what it may do. */
export function Tending({ id }: { id: string }) {
  const agent = useAgent(id);
  if (!agent) return null;
  const { connection, plugin, team } = agent;
  const close = () => useBrahma.setState({ tending: undefined });
  const handsOn = connection && !TEXT_ONLY.has(connection.kind);
  const remove = async () => {
    const sure = await ask({ title: `Remove ${agent.name}?`, text: 'Its key is deleted from this PC. Conversations with it stay in the list until you delete them.', yes: 'Remove' });
    if (sure) await attempt(brahma.removeAgent(id));
  };
  return (
    <Sheet label={`Setup for ${agent.name}`} onClose={close}>
      <div className="tending" style={{ '--hue': agent.hue } as CSSProperties}>
        <header className="sheet-head">
          <Medallion agent={agent} size={56} glow={agent.health.state === 'ready' ? 'ready' : 'off'} />
          <div>
            <h2>{agent.name}</h2>
            <p>{agent.blurb || agent.role}</p>
          </div>
        </header>
        <Connect agent={agent} />
        {connection && connection.kind !== 'handoff' && <Model agent={agent} connection={connection} />}
        {handsOn && <Rules agent={agent} />}
        <section>
          <div className="setting">
            <div>
              <h3>Gets work from Brahma</h3>
              <p>When this is off, {agent.name} sits on the bench. You can still talk to it here.</p>
            </div>
            <Switch on={!agent.onBench} label="Gets work from Brahma" onChange={(on) => void attempt(brahma.changeAgent(id, { onBench: !on }))} />
          </div>
        </section>
        {team && <Team agent={agent} team={team} />}
        {(connection || plugin) && (
          <section className="row">
            {connection && (
              <Button look="plain" icon={<Unplug size={16} />} onClick={() => void attempt(brahma.disconnectAgent(id))}>
                Disconnect
              </Button>
            )}
            {plugin && (
              <Button look="plain" icon={<Trash2 size={16} />} onClick={() => void remove()}>
                Remove {agent.name}
              </Button>
            )}
          </section>
        )}
      </div>
    </Sheet>
  );
}

/** The ways to reach an agent, and whatever the chosen one needs to know. */
function Connect({ agent }: { agent: Agent }) {
  const { options, connection, found, health, hasKey, id } = agent;
  const [kind, setKind] = useState(connection?.kind ?? found ?? options[0]!.kind);
  const option = options.find((one) => one.kind === kind)!;
  const same = connection?.kind === kind;
  const [address, setAddress] = useState(connection?.baseUrl ?? option.baseUrl ?? '');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const needsKey = option.keyUrl !== undefined;
  const missingKey = needsKey && !key && !(same && hasKey) && option.keyUrl !== '';

  const choose = (next: ConnectionOption) => {
    setKind(next.kind);
    setAddress(next.baseUrl ?? '');
    setKey('');
  };
  const connect = async () => {
    setBusy(true);
    const wanted: Connection = { ...(same ? connection : undefined), kind, ...(option.asksForUrl && { baseUrl: address.trim() }) };
    const now = await attempt(brahma.connectAgent(id, wanted, key || undefined));
    setBusy(false);
    setKey('');
    if (now?.health.state === 'ready') tell({ title: `${agent.name} is connected`, fix: now.health.detail, tone: 'good' });
  };
  const showSetup = option.setup && found !== kind && !(same && health.state === 'ready');
  return (
    <section>
      <h3>How Brahma reaches it</h3>
      <div className="ways" role="radiogroup" aria-label="Ways to connect">
        {options.map((one) => (
          <button key={one.kind} type="button" role="radio" className="way" aria-checked={one.kind === kind} onClick={() => choose(one)}>
            <i className="radio" />
            <span>
              <b>{one.label}</b>
              <small>{one.note}</small>
            </span>
            <em data-cost={one.billing}>{found === one.kind && !connection ? 'Ready on this PC' : BILLING[one.billing]}</em>
          </button>
        ))}
      </div>
      {option.asksForUrl && (
        <label className="labelled">
          Address
          <input className="field" type="text" spellCheck={false} placeholder="http://192.168.1.20:11434" value={address} onChange={(event) => setAddress(event.target.value)} />
        </label>
      )}
      {needsKey && (
        <label className="labelled">
          {option.keyUrl ? 'Key' : 'Key, if it needs one'}
          <input
            className="field"
            type="password"
            autoComplete="off"
            placeholder={same && hasKey ? 'Saved. Type a new one to replace it.' : ''}
            value={key}
            onChange={(event) => setKey(event.target.value)}
          />
          <small>
            Kept on this PC, locked with your Windows sign-in.{' '}
            {option.keyUrl && (
              <button type="button" className="link" onClick={() => void brahma.openLink(option.keyUrl!)}>
                Get a key
              </button>
            )}
          </small>
        </label>
      )}
      {showSetup && <Steps steps={option.setup!} />}
      {same && (
        <p className="health" data-state={health.state}>
          <i className="lamp" /> {health.detail}
        </p>
      )}
      <div className="row">
        {(!same || key || health.state !== 'ready' || (option.asksForUrl && address !== connection?.baseUrl)) && (
          <Button look="main" disabled={busy || missingKey || (option.asksForUrl && !address.trim())} onClick={() => void connect()}>
            {busy ? 'Connecting…' : same ? 'Connect again' : 'Connect'}
          </Button>
        )}
        {same && health.state === 'ready' && !key && (
          <Button icon={<RefreshCw size={15} />} onClick={() => void attempt(brahma.checkAgent(id))}>
            Check again
          </Button>
        )}
      </div>
    </section>
  );
}

/** What its owner does when a program isn't there yet. Brahma never installs anything by itself. */
function Steps({ steps }: { steps: SetupStep[] }) {
  return (
    <ol className="setup">
      {steps.map((step) => (
        <li key={step.text}>
          <span>{step.text}</span>
          {step.command && <Command text={step.command} />}
          {step.url && (
            <Button look="plain" icon={<ExternalLink size={15} />} onClick={() => void brahma.openLink(step.url!)}>
              {step.url.replace('https://', '')}
            </Button>
          )}
        </li>
      ))}
    </ol>
  );
}

function Command({ text }: { text: string }) {
  const [copied, copy] = useCopy();
  return (
    <span className="command">
      <code>{text}</code>
      <IconButton label={copied ? 'Copied' : 'Copy'} onClick={() => copy(text)}>
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </IconButton>
    </span>
  );
}

function Model({ agent, connection }: { agent: Agent; connection: Connection }) {
  const [models, setModels] = useState<ModelInfo[]>();
  const use = (model: string) => void attempt(brahma.connectAgent(agent.id, { ...connection, model: model || undefined }));
  const load = () => void attempt(brahma.listModels(agent.id)).then((list) => setModels(list ?? []));
  const current = connection.model ?? '';
  return (
    <section>
      <div className="setting">
        <div>
          <h3>Model</h3>
          <p>Left alone, {agent.name} uses its usual one.</p>
        </div>
        <span onPointerDown={models ? undefined : load} onKeyDown={models ? undefined : load}>
          <Menu label="Choose a model" side="below" align="end" className="button" face={models?.find(({ id }) => id === current)?.label ?? (current || 'Its usual model')}>
            <Item title="Its usual model" chosen={!current} onChoose={() => use('')} />
            {models?.map((model) => <Item key={model.id} title={model.label} note={model.note} chosen={model.id === current} onChoose={() => use(model.id)} />)}
            {!models && <p className="menu-note">Asking {agent.name}…</p>}
            <div className="menu-field">
              <Field aria-label="Another model" placeholder="Or type a model’s name" value="" onDone={use} />
            </div>
          </Menu>
        </span>
      </div>
    </section>
  );
}

const ACCESS: Record<Access, { label: string; means: string }> = {
  read: { label: 'Only look', means: 'It reads and answers. It never changes a file.' },
  ask: { label: 'Ask me first', means: 'It asks before it changes files or runs commands.' },
  edit: { label: 'Work freely', means: 'It changes files in its folder without asking. Riskier steps still need your yes.' },
};

function Rules({ agent }: { agent: Agent }) {
  const choose = async () => {
    const folder = await attempt(brahma.pickFolder(`Choose the folder ${agent.name} works in`));
    if (folder) await attempt(brahma.changeAgent(agent.id, { folder }));
  };
  return (
    <section>
      <h3>What it may do</h3>
      <Choice
        label="What it may do"
        value={agent.access}
        options={(Object.keys(ACCESS) as Access[]).map((value) => ({ value, label: ACCESS[value].label }))}
        onChange={(access) => void attempt(brahma.changeAgent(agent.id, { access }))}
      />
      <p>{ACCESS[agent.access].means}</p>
      <div className="setting">
        <div>
          <h3>Folder for its own channel</h3>
          <p title={agent.folder}>{agent.folder ? baseName(agent.folder) : 'A folder of its own in your Brahma folder.'}</p>
        </div>
        <div className="row">
          {agent.folder && (
            <Button look="plain" onClick={() => void attempt(brahma.changeAgent(agent.id, { folder: undefined }))}>
              Use its own
            </Button>
          )}
          <Button icon={<FolderOpen size={16} />} onClick={() => void choose()}>
            Choose
          </Button>
        </div>
      </div>
    </section>
  );
}

/** The sub-agents an agent can call on. */
function Team({ agent, team }: { agent: Agent; team: TeamMember[] }) {
  const save = (next: TeamMember[]) => void attempt(brahma.changeAgent(agent.id, { team: next }));
  const edit = (index: number, change: Partial<TeamMember>) => save(team.map((member, i) => (i === index ? { ...member, ...change } : member)));
  const fresh: TeamMember = { name: `Helper ${team.length + 1}`, does: 'Helps with one part of the work.', instructions: 'Do exactly the part you were given and report what you did.', readOnly: false };
  return (
    <section>
      <h3>Its team</h3>
      <p>{agent.name} hands parts of its work to these sub-agents.</p>
      <ul className="team">
        {team.map((member, i) => (
          <li key={i}>
            <details>
              <summary>
                <b>{member.name}</b>
                <small>{member.does}</small>
              </summary>
              <label className="labelled">
                Name
                <Field value={member.name} maxLength={24} onDone={(name) => name.trim() && edit(i, { name: name.trim() })} />
              </label>
              <label className="labelled">
                When to call on it
                <Field value={member.does} onDone={(does) => edit(i, { does })} />
              </label>
              <label className="labelled">
                Its instructions
                <textarea className="field" rows={4} defaultValue={member.instructions} onBlur={(event) => edit(i, { instructions: event.target.value })} />
              </label>
              <div className="setting">
                <p>It only looks, and never changes a file.</p>
                <Switch on={member.readOnly} label="Only looks" onChange={(readOnly) => edit(i, { readOnly })} />
              </div>
              <Button look="plain" icon={<Trash2 size={15} />} onClick={() => save(team.filter((_, index) => index !== i))}>
                Take {member.name} off the team
              </Button>
            </details>
          </li>
        ))}
      </ul>
      <Button icon={<Plus size={16} />} onClick={() => save([...team, fresh])}>
        Add a team member
      </Button>
    </section>
  );
}

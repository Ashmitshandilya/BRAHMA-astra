import { Download, FolderOpen, Play, Trash2 } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import type { ModelInfo, Settings as Wishes } from '@shared/types';
import { brahma } from '../bridge';
import { hear } from '../call/useCall';
import { baseName } from '../Composer';
import { attempt, go, tell, useBrahma } from '../state';
import { Button, Choice, Field, IconButton, Switch } from '../ui/controls';
import { Medallion } from '../ui/Medallion';
import { Item, Menu } from '../ui/Menu';
import { ask } from '../ui/Question';
import { CREDITS } from './credits';

const change = (wish: Partial<Wishes>) => void attempt(brahma.changeSettings(wish));

export function Settings() {
  const settings = useBrahma((state) => state.settings);
  const version = useBrahma((state) => state.version);
  return (
    <div className="page">
      <h1>Settings</h1>
      <section className="settings">
        <h2>You and Brahma</h2>
        <Row title="What Brahma calls you">
          <Field className="field short" aria-label="Your name" maxLength={40} value={settings.ownerName} onDone={(ownerName) => change({ ownerName: ownerName.trim() })} />
        </Row>
        <Brain />
        <Row title="Before agents start" note={settings.mode === 'ask' ? 'You see every plan first and say yes.' : 'Work starts as soon as there is a plan.'}>
          <Choice
            label="Before agents start"
            value={settings.mode}
            options={[
              { value: 'ask', label: 'Ask me first' },
              { value: 'go', label: 'Just go ahead' },
            ]}
            onChange={(mode) => change({ mode })}
          />
        </Row>
      </section>
      <Voice />
      <Folders />
      <section className="settings">
        <h2>On this PC</h2>
        <Row title="Shortcut that brings Brahma up" note="Click the field and press the keys you want.">
          <Shortcut value={settings.shortcut} />
        </Row>
        <Row title="Start with Windows" note="Brahma waits quietly next to the clock.">
          <Switch on={settings.openAtLogin} label="Start with Windows" onChange={(openAtLogin) => change({ openAtLogin })} />
        </Row>
        <Row title="Keep working when the window is closed" note="Agents finish their work, and Brahma stays next to the clock.">
          <Switch on={settings.keepInTray} label="Keep working when the window is closed" onChange={(keepInTray) => change({ keepInTray })} />
        </Row>
        <Row title="Movement" note="Calm stands almost still and uses less of your graphics card.">
          <Choice
            label="Movement"
            value={settings.motion}
            options={[
              { value: 'full', label: 'Full' },
              { value: 'calm', label: 'Calm' },
            ]}
            onChange={(motion) => change({ motion })}
          />
        </Row>
      </section>
      <Keeping />
      <section className="settings about">
        <h2>About</h2>
        <p>Brahma {version}. Everything you say, write and make is kept on this PC. Only the agents you connect receive what you send them.</p>
        <details>
          <summary>Thanks to</summary>
          <ul>
            {CREDITS.map(({ name, by, licence }) => (
              <li key={name}>
                <b>{name}</b> {by}. {licence}
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}

function Row({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="setting">
      <div>
        <h3>{title}</h3>
        {note && <p>{note}</p>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

function Brain() {
  const brain = useBrahma((state) => state.brain);
  const agents = useBrahma((state) => state.agents);
  const settings = useBrahma((state) => state.settings);
  const [models, setModels] = useState<{ of: string; list: ModelInfo[] }>();
  const able = agents.filter(({ connection }) => connection && connection.kind !== 'handoff');
  const agent = agents.find(({ id }) => id === brain.agentId);
  const load = () => {
    if (!agent || models?.of === agent.id) return;
    void attempt(brahma.listModels(agent.id)).then((list) => setModels({ of: agent.id, list: list ?? [] }));
  };
  const list = models?.of === agent?.id ? models?.list : undefined;
  const chosen = settings.brainModel;
  return (
    <Row title="The AI Brahma thinks with" note={agent ? 'It plans, reads the reports and talks to you.' : 'None is connected, so Brahma only plays tasks through.'}>
      {able.length > 0 && (
        <Menu label="The AI Brahma thinks with" side="below" align="end" className="button" face={<>{agent && <Medallion agent={agent} size={22} />} {agent?.name ?? 'Choose'}</>}>
          {able.map((one) => (
            <Item
              key={one.id}
              icon={<Medallion agent={one} size={26} glow={one.health.state === 'ready' ? 'ready' : 'off'} />}
              title={one.name}
              note={one.options.find(({ kind }) => kind === one.connection!.kind)?.label}
              chosen={one.id === brain.agentId}
              onChoose={() => change({ brainAgentId: one.id, brainModel: '' })}
            />
          ))}
        </Menu>
      )}
      {agent ? (
        <span onPointerDown={load} onKeyDown={load}>
          <Menu label="Model" side="below" align="end" className="button" face={list?.find(({ id }) => id === chosen)?.label ?? (chosen || 'Its usual model')}>
            <Item title="Its usual model" chosen={!chosen} onChoose={() => change({ brainModel: '' })} />
            {list?.map((model) => <Item key={model.id} title={model.label} note={model.note} chosen={model.id === chosen} onChoose={() => change({ brainModel: model.id })} />)}
            {!list && <p className="menu-note">Asking {agent.name}…</p>}
            <div className="menu-field">
              <Field aria-label="Another model" placeholder="Or type a model’s name" value="" onDone={(brainModel) => change({ brainModel: brainModel.trim() })} />
            </div>
          </Menu>
        </span>
      ) : (
        <Button look="main" onClick={() => useBrahma.setState({ tending: 'claude' })}>
          Connect Claude
        </Button>
      )}
    </Row>
  );
}

/** The ten voices that come with the speech model, named and described by how they sound. */
const VOICES = [
  { name: 'Tara', sound: 'Calm and even' },
  { name: 'Ila', sound: 'Bright and lively' },
  { name: 'Mira', sound: 'Warm, with feeling' },
  { name: 'Asha', sound: 'Quick and clear' },
  { name: 'Uma', sound: 'Soft and low' },
  { name: 'Kabir', sound: 'Light and clear' },
  { name: 'Dev', sound: 'Deep and steady' },
  { name: 'Arun', sound: 'Quick and direct' },
  { name: 'Rishi', sound: 'Warm, with feeling' },
  { name: 'Om', sound: 'Deepest and softest' },
];

const SPEEDS = [
  { value: '0.95', label: 'Slower' },
  { value: '1.05', label: 'Normal' },
  { value: '1.2', label: 'Faster' },
];

function Voice() {
  const { state, progress, megabytes, detail } = useBrahma((now) => now.voice);
  const { voice, voiceSpeed } = useBrahma((now) => now.settings);
  const calling = useBrahma((now) => now.calling !== undefined);
  const [playing, setPlaying] = useState(false);
  const try_ = async () => {
    setPlaying(true);
    await attempt(hear(voice, voiceSpeed));
    setPlaying(false);
  };
  const remove = async () => {
    const sure = await ask({ title: 'Remove the voice?', text: `This frees ${megabytes} MB. You can download it again for your next call.`, yes: 'Remove' });
    if (sure) await attempt(brahma.removeVoice());
  };
  return (
    <section className="settings">
      <h2>Voice</h2>
      {state === 'ready' ? (
        <>
          <Row title="How Brahma sounds" note={VOICES[voice]?.sound}>
            <Menu label="How Brahma sounds" side="below" align="end" className="button" face={VOICES[voice]?.name}>
              {VOICES.map(({ name, sound }, i) => (
                <Item key={name} title={name} note={sound} chosen={i === voice} onChoose={() => change({ voice: i })} />
              ))}
            </Menu>
            <Button icon={<Play size={14} fill="currentColor" />} disabled={playing || calling} onClick={() => void try_()}>
              Listen
            </Button>
          </Row>
          <Row title="How fast it talks">
            <Choice label="How fast it talks" value={String(voiceSpeed)} options={SPEEDS} onChange={(speed) => change({ voiceSpeed: Number(speed) })} />
          </Row>
          <Row title="Voice files" note={`${megabytes} MB on this PC. Calls work without the internet, as far as Brahma’s own ears and mouth go.`}>
            <Button look="plain" icon={<Trash2 size={15} />} disabled={calling} onClick={() => void remove()}>
              Remove
            </Button>
          </Row>
        </>
      ) : (
        <Row
          title="Talk to Brahma out loud"
          note={state === 'installing' ? `${Math.round(progress * megabytes)} of ${megabytes} MB` : (detail ?? `One free download of ${megabytes} MB. Your voice never leaves this PC.`)}
        >
          {state === 'installing' ? (
            <Button onClick={() => void attempt(brahma.removeVoice())}>Stop</Button>
          ) : (
            <Button icon={<Download size={16} />} onClick={() => void attempt(brahma.installVoice())}>
              {state === 'failed' ? 'Try again' : 'Download'}
            </Button>
          )}
        </Row>
      )}
    </section>
  );
}

function Folders() {
  const { missionsFolder, trustedFolders } = useBrahma((state) => state.settings);
  const choose = async () => {
    const folder = await attempt(brahma.pickFolder('Choose where agents put what they make'));
    if (folder) change({ missionsFolder: folder });
  };
  return (
    <section className="settings">
      <h2>Folders</h2>
      <Row title="Where agents put what they make" note={<span title={missionsFolder}>{missionsFolder}</span>}>
        <Button look="plain" onClick={() => void attempt(brahma.openPath(missionsFolder))}>
          Open
        </Button>
        <Button icon={<FolderOpen size={16} />} onClick={() => void choose()}>
          Change
        </Button>
      </Row>
      {trustedFolders.length > 0 && (
        <Row title="Projects you trust" note="Agents may follow the settings these projects bring along.">
          <ul className="files">
            {trustedFolders.map((folder) => (
              <li key={folder} title={folder}>
                <span>{baseName(folder)}</span>
                <IconButton label="Stop trusting it" onClick={() => change({ trustedFolders: trustedFolders.filter((other) => other !== folder) })}>
                  <Trash2 size={13} />
                </IconButton>
              </li>
            ))}
          </ul>
        </Row>
      )}
    </section>
  );
}

const MODIFIERS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph']);

/** The name Electron gives a key. */
function keyName({ code, key }: KeyboardEvent): string | undefined {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(key)) return key;
  return { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' }[key];
}

function Shortcut({ value }: { value: string }) {
  const press = (event: KeyboardEvent) => {
    if (event.key === 'Tab') return;
    event.preventDefault();
    if (event.key === 'Backspace' || event.key === 'Delete') return change({ shortcut: '' });
    const key = keyName(event);
    const held = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter(Boolean);
    if (MODIFIERS.has(event.key) || !key || held.filter((name) => name !== 'Shift').length === 0) return;
    change({ shortcut: [...held, key].join('+') });
  };
  return <input className="field short" aria-label="Shortcut" readOnly value={value.replaceAll('+', ' + ').replace('Control', 'Ctrl')} placeholder="None" onKeyDown={press} />;
}

function Keeping() {
  const save = async () => {
    const file = await attempt(brahma.exportData());
    if (file) tell({ title: 'Saved', fix: file, tone: 'good' });
  };
  const erase = async () => {
    const sure = await ask({
      title: 'Erase everything?',
      text: 'All conversations, tasks and notes will be gone for good. Your agents, skills, settings and the files that were made stay.',
      yes: 'Erase everything',
    });
    if (!sure) return;
    await attempt(brahma.eraseData());
    go({ page: 'hub' });
  };
  return (
    <section className="settings">
      <h2>Your data</h2>
      <Row title="Save a copy" note="Every conversation, task and note in one file.">
        <Button onClick={() => void save()}>Save a copy</Button>
      </Row>
      <Row title="Start over" note="Erases conversations, tasks and notes from this PC.">
        <Button look="danger" onClick={() => void erase()}>
          Erase everything
        </Button>
      </Row>
    </section>
  );
}

import { ArrowUp, AtSign, AudioLines, FileText, Folder, FolderOpen, Paperclip, Plus, Sparkles, Square, X } from 'lucide-react';
import { type ClipboardEvent, type CSSProperties, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { Agent, Skill } from '@shared/types';
import { scene } from './Backdrop';
import { brahma } from './bridge';
import { attempt, draftKey, go, type Place, send, threadOf, useAgent, useBrahma, useDraft, useThread, writeDraft } from './state';
import { IconButton } from './ui/controls';
import { Medallion } from './ui/Medallion';
import { Item, Menu } from './ui/Menu';
import { condition } from './words';

/** Something that can be named in a task: an agent with @, a skill with /. */
interface Named {
  sign: '@' | '/';
  name: string;
  note: string;
  hue: string;
  agent?: Agent;
}

const namedFrom = (agents: Agent[], skills: Skill[]): Named[] => [
  ...agents.map((agent): Named => ({ sign: '@', name: agent.name, note: condition(agent), hue: agent.hue, agent })),
  ...skills.filter(({ enabled }) => enabled).map((skill): Named => ({ sign: '/', name: skill.name, note: skill.description, hue: '#f6a9c4' })),
];

const plain = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Cuts a text at the names in it, so that every second piece is one. Longer names win: “@Claude Code” is not Claude. */
function cut(text: string, names: Named[]): string[] {
  if (names.length === 0) return [text];
  const all = names.map(({ sign, name }) => plain(sign + name)).sort((a, b) => b.length - a.length);
  return text.split(new RegExp(`(?<![^\\s("'“‘])(${all.join('|')})(?![\\w-])`));
}

export const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** Puts dropped or pasted files into the draft. A folder becomes the place to work in. */
export async function take(key: string, files: Iterable<File>): Promise<void> {
  const paths = [...files].map((file) => window.brahma.pathOf(file)).filter(Boolean);
  if (paths.length === 0) return;
  const dropped = await attempt(brahma.describePaths(paths));
  if (!dropped) return;
  const before = useBrahma.getState().drafts[key]?.files ?? [];
  writeDraft(key, { files: [...before, ...dropped.files], ...(dropped.folder && { folder: dropped.folder }) });
}

interface Props {
  place: Extract<Place, { page: 'hub' | 'agent' }>;
  /** An answer is being written in this conversation. */
  busy: boolean;
}

/** The box where a task is given. */
export function Composer({ place, busy }: Props) {
  const key = draftKey(place);
  const draft = useDraft(key);
  const thread = useThread(threadOf(place));
  const agent = useAgent(place.page === 'agent' ? place.id : undefined);
  const agents = useBrahma((state) => state.agents);
  const skills = useBrahma((state) => state.skills);
  const box = useRef<HTMLTextAreaElement>(null);
  const names = useMemo(() => namedFrom(place.page === 'hub' ? agents : [], skills), [place.page, agents, skills]);
  const pieces = useMemo(() => cut(draft.text, names), [draft.text, names]);
  const named = names.flatMap(({ agent, sign, name }) => (agent && pieces.includes(sign + name) ? agent.id : [])).join();
  const guess = useGuess(box, draft.text, names, key);
  const folder = draft.folder ?? thread?.folder ?? agent?.folder;
  const empty = !draft.text.trim() && draft.files.length === 0;

  useEffect(() => box.current?.focus(), [key]);

  // Whoever is named lights up until the task is on its way.
  useEffect(() => {
    useBrahma.setState({ named: named.split(',') });
    return () => useBrahma.setState({ named: [] });
  }, [named]);

  const give = () => {
    if (empty || (agent && busy)) return;
    scene.stage?.ring(0.05);
    void send(place, draft);
  };

  const press = (event: KeyboardEvent) => {
    if (guess.press(event)) return;
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      give();
    }
    if (event.key === 'Escape' && busy && thread) void attempt(brahma.stop(thread.id));
  };

  const write = (text: string) => {
    writeDraft(key, { text });
    scene.stage?.ring(0.006);
  };

  const insert = (sign: string) => {
    const gap = draft.text && !/\s$/.test(draft.text) ? ' ' : '';
    writeDraft(key, { text: `${draft.text}${gap}${sign}` });
    requestAnimationFrame(() => box.current?.focus());
  };

  const paste = (event: ClipboardEvent) => {
    if (event.clipboardData.files.length === 0) return;
    event.preventDefault();
    void take(key, event.clipboardData.files);
  };

  const attach = async () => {
    const files = await attempt(brahma.pickFiles());
    if (files?.length) writeDraft(key, { files: [...draft.files, ...files] });
  };

  const choose = async () => {
    const chosen = await attempt(brahma.pickFolder('Choose the folder to work in'));
    if (chosen) writeDraft(key, { folder: chosen });
  };

  const placeholder = agent ? `Message ${agent.name}` : thread ? 'Reply to Brahma' : 'Give Brahma a task';
  return (
    <div className="composer" data-busy={busy} data-page={place.page}>
      {guess.list}
      {draft.files.length > 0 && (
        <ul className="files">
          {draft.files.map((file) => (
            <li key={file.path}>
              <FileText size={15} />
              <span>{file.name}</span>
              <button type="button" aria-label={`Leave out ${file.name}`} onClick={() => writeDraft(key, { files: draft.files.filter((other) => other !== file) })}>
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-text">
        <Mirror pieces={pieces} names={names} />
        <textarea
          ref={box}
          rows={1}
          value={draft.text}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(event) => write(event.target.value)}
          onKeyDown={press}
          onSelect={guess.look}
          onPaste={paste}
        />
      </div>
      <div className="composer-row">
        <Menu label="Add something" tip className="icon-button" face={<Plus />}>
          <Item icon={<Paperclip />} title="Attach files" onChoose={() => void attach()} />
          <Item icon={<FolderOpen />} title="Work in a folder" note="Agents can read and change what is in it" onChoose={() => void choose()} />
          {place.page === 'hub' && <Item icon={<AtSign />} title="Ask for an agent" onChoose={() => insert('@')} />}
          <Item icon={<Sparkles />} title="Use a skill" onChoose={() => insert('/')} />
        </Menu>
        {folder && (
          <span className="chip" title={folder}>
            <Folder size={14} />
            <span>{baseName(folder)}</span>
            <button type="button" aria-label="Don’t work in this folder" onClick={() => writeDraft(key, { folder: '' })}>
              <X size={13} />
            </button>
          </span>
        )}
        {place.page === 'hub' && <Mode />}
        <span className="grow" />
        {place.page === 'hub' && <Brain />}
        {place.page === 'hub' && (
          <button type="button" className="call-button" aria-label="Call Brahma" data-tip="Talk to Brahma out loud" onClick={() => useBrahma.setState({ calling: 'open' })}>
            <AudioLines size={18} />
            <span>Call Brahma</span>
          </button>
        )}
        {busy && empty ? (
          <IconButton label="Stop" className="send" data-stop onClick={() => thread && void attempt(brahma.stop(thread.id))}>
            <Square size={13} fill="currentColor" />
          </IconButton>
        ) : (
          <IconButton label="Send" className="send" disabled={empty || Boolean(agent && busy)} onClick={give}>
            <ArrowUp size={20} strokeWidth={2.2} />
          </IconButton>
        )}
      </div>
    </div>
  );
}

/** The same words behind the field. They give it its height, and names their colour. */
function Mirror({ pieces, names }: { pieces: string[]; names: Named[] }) {
  return (
    <div className="mirror" aria-hidden>
      {pieces.map((piece, i) => {
        const named = i % 2 ? names.find(({ sign, name }) => sign + name === piece) : undefined;
        return named ? (
          <mark key={i} style={{ '--hue': named.hue } as CSSProperties}>
            {piece}
          </mark>
        ) : (
          piece
        );
      })}{' '}
    </div>
  );
}

/** Offers names while an @ or a / is being typed. */
function useGuess(box: React.RefObject<HTMLTextAreaElement | null>, text: string, names: Named[], key: string) {
  const [caret, setCaret] = useState(0);
  const [chosen, setChosen] = useState(0);
  const [closedAt, setClosedAt] = useState('');

  const before = text.slice(0, caret);
  const token = /(?:^|\s)([@/])([^\s@/]+(?: [^\s@/]*)?|)$/.exec(before);
  const options = useMemo(() => {
    if (!token) return [];
    const typed = token[2]!.trimEnd().toLowerCase();
    const close = names.filter(({ sign, name }) => sign === token[1] && name.toLowerCase().startsWith(typed));
    return close.length === 1 && close[0]!.name.length === typed.length ? [] : close.slice(0, 6);
  }, [token?.[1], token?.[2], names]);
  const open = options.length > 0 && closedAt !== before;
  const at = Math.min(chosen, options.length - 1);

  const put = ({ sign, name }: Named) => {
    const start = caret - token![2]!.length - 1;
    const filled = `${text.slice(0, start)}${sign}${name} `;
    writeDraft(key, { text: filled + text.slice(caret).trimStart() });
    setClosedAt(filled);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(filled.length, filled.length);
    });
  };

  return {
    look() {
      setCaret(box.current?.selectionStart ?? 0);
      setChosen(0);
    },
    press(event: KeyboardEvent): boolean {
      if (!open) return false;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        setChosen((at + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
      } else if (event.key === 'Enter' || event.key === 'Tab') put(options[at]!);
      else if (event.key === 'Escape') setClosedAt(before);
      else return false;
      event.preventDefault();
      return true;
    },
    list: open && (
      <ul className="guess" role="listbox" aria-label={token![1] === '@' ? 'Agents' : 'Skills'}>
        {options.map((named, i) => (
          <li key={named.name} role="option" aria-selected={i === at} onPointerEnter={() => setChosen(i)} onPointerDown={(event) => (event.preventDefault(), put(named))}>
            {named.agent ? <Medallion agent={named.agent} size={28} /> : <Sparkles size={16} />}
            <b>{named.name}</b>
            <span>{named.note}</span>
          </li>
        ))}
      </ul>
    ),
  };
}

function Mode() {
  const mode = useBrahma((state) => state.settings.mode);
  const asks = mode === 'ask';
  return (
    <button
      type="button"
      className="chip"
      data-on={!asks}
      data-tip={asks ? 'You see the plan before anyone starts' : 'Agents start as soon as there is a plan'}
      onClick={() => void attempt(brahma.changeSettings({ mode: asks ? 'go' : 'ask' }))}
    >
      <i className="lamp" />
      {asks ? 'Ask me first' : 'Just go ahead'}
    </button>
  );
}

/** Which AI Brahma thinks with, and a quick way to change it. */
function Brain() {
  const brain = useBrahma((state) => state.brain);
  const agents = useBrahma((state) => state.agents);
  const able = agents.filter(({ connection }) => connection && connection.kind !== 'handoff');
  const agent = agents.find(({ id }) => id === brain.agentId);
  return (
    <Menu
      label="The AI Brahma thinks with"
      tip
      align="end"
      className="brain"
      face={
        <span data-state={brain.demo ? 'demo' : brain.ready ? 'ready' : 'down'}>
          <i className="lamp" />
          {agent?.name ?? 'Demo mode'}
        </span>
      }
    >
      {able.map((one) => (
        <Item
          key={one.id}
          icon={<Medallion agent={one} size={26} glow={one.health.state === 'ready' ? 'ready' : 'off'} />}
          title={one.name}
          note={[one.options.find(({ kind }) => kind === one.connection!.kind)?.label, one.connection!.model].filter(Boolean).join(', ')}
          chosen={one.id === brain.agentId}
          onChoose={() => void attempt(brahma.changeSettings({ brainAgentId: one.id, brainModel: '' }))}
        />
      ))}
      {able.length === 0 && <p className="menu-note">No AI is connected yet, so Brahma only plays tasks through.</p>}
      {able.length === 0 ? (
        <Item icon={<Plus />} title="Connect Claude" onChoose={() => useBrahma.setState({ tending: 'claude' })} />
      ) : (
        <Item title="Choose a model" onChoose={() => go({ page: 'settings' })} />
      )}
    </Menu>
  );
}

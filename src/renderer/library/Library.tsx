import { FolderInput, FolderOpen, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import type { Skill } from '@shared/types';
import { brahma } from '../bridge';
import { attempt, tell, useBrahma } from '../state';
import { Button, Choice, IconButton, Switch } from '../ui/controls';
import { Item, Menu } from '../ui/Menu';
import { Prose } from '../ui/Prose';
import { ask } from '../ui/Question';
import { titled, when } from '../words';

/** What Brahma has learned: ways of doing a job, and facts about its owner. */
export function Library() {
  const [tab, setTab] = useState<'skills' | 'memory'>('skills');
  return (
    <div className="page">
      <h1>{tab === 'skills' ? 'Skills' : 'Memory'}</h1>
      <p className="lead">
        {tab === 'skills'
          ? 'A skill is a proven way of doing a job. Brahma picks the right one and hands it to the agent that does the work.'
          : 'Short facts Brahma keeps in mind in every conversation.'}
      </p>
      <Choice
        label="What to look at"
        value={tab}
        options={[
          { value: 'skills', label: 'Skills' },
          { value: 'memory', label: 'Memory' },
        ]}
        onChange={setTab}
      />
      {tab === 'skills' ? <Skills /> : <Memory />}
    </div>
  );
}

const BLANK = `---
name: weekly-review
description: Use this when the week's work has to be summed up for the owner.
---

# Weekly review

1. Say what to look at first.
2. Say what a good result looks like.
3. Say what to leave out.
`;

const FROM: Record<Exclude<Skill['source'], 'brahma'>, string> = { claude: 'Found in Claude Code', agents: 'Found on this PC' };

function Skills() {
  const skills = useBrahma((state) => state.skills);
  const [open, setOpen] = useState<string>();
  const [writing, setWriting] = useState(false);

  const bring = async (from: string | null | undefined) => {
    const skill = from && (await attempt(brahma.importSkill(from)));
    if (!skill) return;
    setOpen(skill.name);
    tell({ title: `Brahma learned “${titled(skill.name)}”`, fix: 'It is switched on.', tone: 'good' });
  };
  const own = skills.filter(({ source }) => source === 'brahma');
  const found = skills.filter(({ source }) => source !== 'brahma');
  const row = (skill: Skill) => <SkillRow key={skill.name} skill={skill} open={open === skill.name} onToggle={() => setOpen(open === skill.name ? undefined : skill.name)} />;
  return (
    <>
      <div className="row">
        <Button look="main" icon={<Plus size={16} />} onClick={() => setWriting(true)}>
          Write a skill
        </Button>
        <Menu label="Bring one in" side="below" className="button" face={<><Upload size={16} /> Bring one in</>}>
          <Item icon={<Upload />} title="From a file" note="A SKILL.md, or a zip with one inside" onChoose={() => void attempt(brahma.pickFiles()).then((files) => bring(files?.[0]?.path))} />
          <Item icon={<FolderInput />} title="From a folder" note="The folder that holds the SKILL.md" onChoose={() => void attempt(brahma.pickFolder('Choose the skill’s folder')).then(bring)} />
        </Menu>
      </div>
      {writing && (
        <SkillEditor
          text={BLANK}
          onDone={(name) => {
            setWriting(false);
            if (name) setOpen(name);
          }}
        />
      )}
      <ul className="skills">{own.map(row)}</ul>
      {found.length > 0 && (
        <>
          <h2>Found on this PC</h2>
          <p>These belong to other programs. Brahma uses one only after you switch it on, so read it first.</p>
          <ul className="skills">{found.map(row)}</ul>
        </>
      )}
    </>
  );
}

function SkillRow({ skill, open, onToggle }: { skill: Skill; open: boolean; onToggle: () => void }) {
  const { name, description, source, enabled, files, hasScripts } = skill;
  return (
    <li data-open={open}>
      <div className="skill-head">
        <button type="button" aria-expanded={open} onClick={onToggle}>
          <b>{titled(name)}</b>
          <span>{description}</span>
          {(source !== 'brahma' || hasScripts) && (
            <small>{[source !== 'brahma' && FROM[source], hasScripts && 'Contains scripts that an agent may run'].filter(Boolean).join('. ')}</small>
          )}
        </button>
        <Switch on={enabled} label={`Use ${titled(name)}`} onChange={(on) => void attempt(brahma.enableSkill(name, on))} />
      </div>
      {open && <SkillText skill={skill} files={files} />}
    </li>
  );
}

function SkillText({ skill, files }: { skill: Skill; files: string[] }) {
  const [text, setText] = useState<string>();
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    void attempt(brahma.readSkill(skill.name)).then(setText);
  }, [skill]);
  if (text === undefined) return null;
  const remove = async () => {
    const sure = await ask({ title: `Delete “${titled(skill.name)}”?`, text: 'The skill and its files are deleted from Brahma’s library.', yes: 'Delete' });
    if (sure) await attempt(brahma.removeSkill(skill.name));
  };
  if (editing) return <SkillEditor text={text} onDone={() => setEditing(false)} />;
  return (
    <div className="skill-text">
      <Prose text={text.replace(/^---[\s\S]*?\n---\s*/, '')} />
      {files.length > 0 && <p>Also in its folder: {files.join(', ')}</p>}
      <div className="row">
        {skill.source === 'brahma' && (
          <Button icon={<Pencil size={15} />} onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
        <Button look="plain" icon={<FolderOpen size={16} />} onClick={() => void attempt(brahma.openPath(skill.path))}>
          Open its folder
        </Button>
        {skill.source === 'brahma' && (
          <Button look="plain" icon={<Trash2 size={15} />} onClick={() => void remove()}>
            Delete
          </Button>
        )}
      </div>
    </div>
  );
}

function SkillEditor({ text, onDone }: { text: string; onDone: (saved?: string) => void }) {
  const [draft, setDraft] = useState(text);
  const save = async () => {
    const skill = await attempt(brahma.saveSkill(draft));
    if (skill) onDone(skill.name);
  };
  return (
    <div className="skill-editor">
      <textarea className="field code-field" aria-label="The skill" autoFocus rows={Math.min(24, draft.split('\n').length + 2)} spellCheck={false} value={draft} onChange={(event) => setDraft(event.target.value)} />
      <p>The name and description at the top tell Brahma when to use it. Everything below is what the agent reads.</p>
      <div className="row">
        <Button look="main" onClick={() => void save()}>
          Save
        </Button>
        <Button look="plain" onClick={() => onDone()}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Memory() {
  const memory = useBrahma((state) => state.memory);
  const [text, setText] = useState('');
  const keep = async () => {
    if (text.trim() && (await attempt(brahma.remember(text)))) setText('');
  };
  const empty: ReactNode = <p className="empty">Nothing yet. Tell Brahma how you like things done, and it will note it here.</p>;
  return (
    <>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          void keep();
        }}
      >
        <input className="field grow" aria-label="Something to remember" placeholder="Keep briefs to one page" value={text} onChange={(event) => setText(event.target.value)} />
        <Button type="submit" disabled={!text.trim()}>
          Remember
        </Button>
      </form>
      {memory.length === 0 && empty}
      <ul className="notes">
        {memory.toReversed().map((note) => (
          <li key={note.id}>
            <span>{note.text}</span>
            <small>{when(note.at)}</small>
            <IconButton label="Forget this" onClick={() => void attempt(brahma.forget(note.id))}>
              <Trash2 size={15} />
            </IconButton>
          </li>
        ))}
      </ul>
    </>
  );
}

import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { parse, stringify } from 'yaml';
import type { Skill, TeamMember } from '@shared/types';
import type { Bus } from './bus';
import { Trouble } from './connect/connector';
import type { Store } from './store';

/*
 * Skills in the open SKILL.md format: a folder with instructions that an agent opens when a task calls for them.
 * Brahma keeps its own library and can also use the ones already on this PC.
 */

interface Parsed {
  name: string;
  description: string;
  body: string;
}

const SCRIPT = /\.(py|js|mjs|ts|sh|ps1|bat|cmd|rb|pl)$/i;
const MAX_ZIP_BYTES = 50_000_000;

export function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/** Reads a SKILL.md, forgiving about everything except a missing description. */
export function parseSkill(text: string, fallbackName = ''): Parsed {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  let head: Record<string, unknown> = {};
  try {
    head = (match && (parse(match[1]!) as Record<string, unknown> | null)) ?? {};
  } catch {
    // Unquoted colons are common in real files. Fall back to reading the two lines that matter.
    for (const line of match![1]!.split(/\r?\n/)) {
      const pair = /^(name|description):\s*(.+)$/.exec(line);
      if (pair) head[pair[1]!] = pair[2]!;
    }
  }
  const name = slug(String(head.name ?? fallbackName));
  const description = String(head.description ?? '').trim();
  if (!name || !description) {
    throw new Trouble({
      title: 'This isn’t a skill yet',
      fix: 'A skill starts with a name and a description between two lines of three dashes.',
    });
  }
  return { name, description, body: (match?.[2] ?? text).trim() };
}

async function filesIn(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
}

export class Skills {
  private skills: Skill[] = [];

  constructor(
    private library: string,
    private pluginRoot: string,
    private store: Store,
    private bus: Bus,
    private elsewhere: { source: Skill['source']; folder: string }[] = [
      { source: 'claude', folder: path.join(homedir(), '.claude', 'skills') },
      { source: 'agents', folder: path.join(homedir(), '.agents', 'skills') },
    ],
  ) {}

  /** Copies the starter skills into the library the first time Brahma runs. */
  async begin(starters: string): Promise<void> {
    const first = await stat(this.library).then(
      () => false,
      () => true,
    );
    if (first) await cp(starters, this.library, { recursive: true });
    await rm(this.pluginRoot, { recursive: true, force: true });
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const choices = this.store.skillChoices();
    const found: Skill[] = [];
    for (const { source, folder } of [{ source: 'brahma' as const, folder: this.library }, ...this.elsewhere]) {
      const names = await readdir(folder).catch(() => [] as string[]);
      for (const entry of names) {
        const home = path.join(folder, entry);
        const text = await readFile(path.join(home, 'SKILL.md'), 'utf8').catch(() => undefined);
        if (text === undefined) continue;
        try {
          const { name, description } = parseSkill(text, entry);
          if (found.some((skill) => skill.name === name)) continue;
          const files = (await filesIn(home)).filter((file) => file !== 'SKILL.md');
          // Brahma's own skills are on unless turned off. Found ones are off until their owner allows them.
          const enabled = choices[name] ?? source === 'brahma';
          found.push({ name, description, source, path: home, enabled, files, hasScripts: files.some((f) => SCRIPT.test(f)) });
        } catch {
          // Not a readable skill. Leave it alone.
        }
      }
    }
    this.skills = found.sort((a, b) => a.name.localeCompare(b.name));
    this.bus.emit({ type: 'skills', skills: this.skills });
  }

  list(): Skill[] {
    return this.skills;
  }

  enabled(): Skill[] {
    return this.skills.filter((skill) => skill.enabled);
  }

  find(name: string): Skill | undefined {
    return this.skills.find((skill) => skill.name === name);
  }

  read(name: string): Promise<string> {
    const skill = this.find(name);
    if (!skill) throw new Trouble({ title: 'That skill is gone', fix: 'It may have been moved or deleted.' });
    return readFile(path.join(skill.path, 'SKILL.md'), 'utf8');
  }

  /** Skills that a text asks for with a slash, such as /find-leads. */
  askedFor(text: string): string[] {
    const words = new Set(text.match(/(?<=^|\s)\/[\w-]+/g));
    return this.enabled().flatMap(({ name }) => (words.has(`/${name}`) ? [name] : []));
  }

  /** The instructions of each named skill, ready to go into a brief. */
  async instructions(names: string[]): Promise<string> {
    const parts: string[] = [];
    for (const name of names) {
      const skill = this.enabled().find((candidate) => candidate.name === name);
      if (!skill) continue;
      const { body } = parseSkill(await this.read(name), name);
      const files = skill.files.length ? `\n\nIts other files are in ${skill.path}: ${skill.files.join(', ')}` : '';
      parts.push(`## Skill: ${name}\n\n${body}${files}`);
    }
    return parts.join('\n\n');
  }

  /** Where the other files of these skills lie, so that an agent may open them. */
  foldersOf(names: string[]): string[] {
    return this.enabled().flatMap(({ name, path: home, files }) => (names.includes(name) && files.length > 0 ? [home] : []));
  }

  async save(text: string): Promise<Skill> {
    const { name, description, body } = parseSkill(text);
    const existing = this.find(name);
    if (existing && existing.source !== 'brahma') {
      throw new Trouble({ title: `There is already a skill called ${name}`, fix: 'Give this one another name.' });
    }
    const folder = path.join(this.library, name);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'SKILL.md'), `---\n${stringify({ name, description })}---\n\n${body}\n`);
    await this.refresh();
    return this.find(name)!;
  }

  /** Brings in a skill folder, a zip of one, or a single SKILL.md. */
  async import(from: string): Promise<Skill> {
    const info = await stat(from);
    if (info.isDirectory()) return this.adopt(from);
    if (/\.(zip|skill)$/i.test(from)) return this.unpack(from, info.size);
    return this.save(await readFile(from, 'utf8'));
  }

  private async adopt(folder: string): Promise<Skill> {
    const text = await readFile(path.join(folder, 'SKILL.md'), 'utf8').catch(() => undefined);
    if (text === undefined) {
      throw new Trouble({ title: 'No skill in that folder', fix: 'Choose the folder that holds the SKILL.md file.' });
    }
    const { name } = parseSkill(text, path.basename(folder));
    await cp(folder, path.join(this.library, name), { recursive: true, dereference: false });
    await this.refresh();
    return this.find(name)!;
  }

  private async unpack(file: string, size: number): Promise<Skill> {
    if (size > MAX_ZIP_BYTES) throw new Trouble({ title: 'That file is too large for a skill', fix: 'Skills are usually a few pages.' });
    const entries = unzipSync(new Uint8Array(await readFile(file)));
    const main = Object.keys(entries).find((name) => /(^|\/)SKILL\.md$/.test(name));
    if (!main) throw new Trouble({ title: 'No skill in that file', fix: 'A skill zip has a SKILL.md inside.' });
    const prefix = main.slice(0, -'SKILL.md'.length);
    const text = new TextDecoder().decode(entries[main]);
    const { name } = parseSkill(text, path.basename(file, path.extname(file)));
    const home = path.join(this.library, name);
    for (const [entry, data] of Object.entries(entries)) {
      if (!entry.startsWith(prefix) || entry.endsWith('/')) continue;
      const target = path.resolve(home, entry.slice(prefix.length));
      if (!target.startsWith(home + path.sep)) continue;
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, data);
    }
    await this.refresh();
    return this.find(name)!;
  }

  async enable(name: string, enabled: boolean): Promise<void> {
    this.store.saveSkillChoices({ ...this.store.skillChoices(), [name]: enabled });
    await this.refresh();
  }

  async remove(name: string): Promise<void> {
    const skill = this.find(name);
    if (skill?.source !== 'brahma') {
      throw new Trouble({ title: 'This skill belongs to another program', fix: 'Turn it off here instead.' });
    }
    await rm(skill.path, { recursive: true, force: true });
    await this.refresh();
  }

  /**
   * A folder Claude Code can load as a plugin, holding the enabled skills and the team.
   * It is named after its contents, so a running agent never has files change under it.
   */
  async pluginFor(team: TeamMember[]): Promise<string | undefined> {
    const skills = this.enabled();
    if (skills.length === 0 && team.length === 0) return undefined;
    const print = createHash('sha256').update(JSON.stringify(team));
    for (const skill of skills) print.update(skill.path).update(await this.read(skill.name));
    const folder = path.join(this.pluginRoot, print.digest('hex').slice(0, 16));
    const manifest = path.join(folder, '.claude-plugin', 'plugin.json');
    if (await stat(manifest).catch(() => undefined)) return folder;
    for (const skill of skills) await cp(skill.path, path.join(folder, 'skills', skill.name), { recursive: true });
    await mkdir(path.join(folder, 'agents'), { recursive: true });
    for (const member of team) {
      const name = slug(member.name);
      const head = { name, description: member.does, ...(member.readOnly && { tools: 'Read, Grep, Glob, WebSearch, WebFetch' }) };
      await writeFile(path.join(folder, 'agents', `${name}.md`), `---\n${stringify(head)}---\n\n${member.instructions}\n`);
    }
    await mkdir(path.dirname(manifest), { recursive: true });
    const about = { name: 'brahma', version: '1.0.0', description: 'The skills and team set up in Brahma.' };
    await writeFile(manifest, JSON.stringify(about));
    return folder;
  }
}

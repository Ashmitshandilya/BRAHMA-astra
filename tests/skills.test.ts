import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bus } from '../src/main/bus';
import { parseSkill, Skills } from '../src/main/skills';
import { Store } from '../src/main/store';

const SKILL = '---\nname: tidy-notes\ndescription: Tidies notes.\n---\n\nSort them.';

describe('reading a SKILL.md', () => {
  it('takes what real files throw at it', () => {
    expect(parseSkill(SKILL)).toEqual({ name: 'tidy-notes', description: 'Tidies notes.', body: 'Sort them.' });
    // An unquoted colon breaks YAML but is common.
    expect(parseSkill('---\nname: a\ndescription: Use when: always\n---\nGo').description).toBe('Use when: always');
    expect(parseSkill('\uFEFF---\r\nname: A B\r\ndescription: |\r\n  Two\r\n  lines\r\n---\r\nGo')).toMatchObject({ name: 'a-b', body: 'Go' });
    expect(parseSkill('---\ndescription: No name\n---\nGo', 'from-folder').name).toBe('from-folder');
  });

  it('refuses a file without a description', () => {
    expect(() => parseSkill('Just some text')).toThrow('This isn’t a skill yet');
  });
});

describe('the library', () => {
  let root: string;
  let store: Store;
  let skills: Skills;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'brahma-skills-'));
    await mkdir(path.join(root, 'found', 'theirs', 'scripts'), { recursive: true });
    await writeFile(path.join(root, 'found', 'theirs', 'SKILL.md'), '---\nname: theirs\ndescription: From elsewhere.\n---\nDo it.');
    await writeFile(path.join(root, 'found', 'theirs', 'scripts', 'run.py'), 'print(1)');
    store = new Store(path.join(root, 'db'));
    skills = new Skills(path.join(root, 'library'), path.join(root, 'plugin'), store, new Bus(), [{ source: 'claude', folder: path.join(root, 'found') }]);
    await skills.begin(path.resolve('resources/skills'));
  });

  afterEach(async () => {
    store.close();
    await rm(root, { recursive: true });
  });

  it('starts with its own skills on, and the ones it found off until their owner allows them', async () => {
    expect(skills.enabled().map((skill) => skill.name)).toEqual(['change-code-safely', 'compare-options', 'find-leads', 'one-page-brief']);
    expect(skills.find('theirs')).toMatchObject({ source: 'claude', enabled: false, hasScripts: true, files: ['scripts/run.py'] });
    await skills.enable('theirs', true);
    expect(await skills.instructions(['theirs'])).toContain('Do it.');
    await skills.enable('theirs', false);
    expect(await skills.instructions(['theirs'])).toBe('');
  });

  it('brings in a file, a folder and a zip', async () => {
    const file = path.join(root, 'SKILL.md');
    await writeFile(file, SKILL);
    expect(await skills.import(file)).toMatchObject({ name: 'tidy-notes', source: 'brahma' });
    expect((await skills.import(path.join(root, 'found', 'theirs'))).source).toBe('brahma');
    const zip = path.join(root, 'packed.zip');
    await writeFile(zip, zipSync({ 'packed/SKILL.md': strToU8(SKILL.replace('tidy-notes', 'packed')), 'packed/ref/more.md': strToU8('More') }));
    expect(await skills.import(zip)).toMatchObject({ name: 'packed', files: ['ref/more.md'] });
  });

  it('never unpacks anything outside the library', async () => {
    const zip = path.join(root, 'evil.zip');
    await writeFile(zip, zipSync({ 'SKILL.md': strToU8(SKILL), '../../escaped.txt': strToU8('x'), 'a/../../../escaped.txt': strToU8('x') }));
    expect((await skills.import(zip)).files).toEqual([]);
    expect(await readdir(root)).not.toContain('escaped.txt');
  });

  it('removes only what is its own', async () => {
    await skills.remove('find-leads');
    expect(skills.find('find-leads')).toBeUndefined();
    await expect(skills.remove('theirs')).rejects.toThrow('belongs to another program');
  });

  it('packs the enabled skills and the team into a plug-in, and makes a new one when they change', async () => {
    const team = [{ name: 'Scout', does: 'Finds things: fast.', instructions: 'You are Scout.', readOnly: true }];
    const folder = (await skills.pluginFor(team))!;
    expect(await skills.pluginFor(team)).toBe(folder);
    expect(JSON.parse(await readFile(path.join(folder, '.claude-plugin', 'plugin.json'), 'utf8')).name).toBe('brahma');
    expect(await readdir(path.join(folder, 'skills'))).toHaveLength(4);
    expect(parseSkill(await readFile(path.join(folder, 'agents', 'scout.md'), 'utf8'))).toMatchObject({ name: 'scout', description: 'Finds things: fast.', body: 'You are Scout.' });
    await skills.enable('find-leads', false);
    expect(await skills.pluginFor(team)).not.toBe(folder);
  });
});

import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ALLOW_ONCE, DENY, type Job } from './connector';

/** Resolves a path from the first folder, and refuses anything that leads out of all of them, links included. */
export async function inside(folders: string[], file: string): Promise<string> {
  const roots = await Promise.all(folders.map((folder) => realpath(folder)));
  let existing = path.resolve(roots[0]!, file);
  let missing = '';
  while (!(await stat(existing).catch(() => undefined))) {
    missing = path.join(path.basename(existing), missing);
    existing = path.dirname(existing);
  }
  const real = path.join(await realpath(existing), missing);
  if (!roots.some((root) => real === root || real.startsWith(root + path.sep))) {
    throw new Error('That path is outside the working folder.');
  }
  return real;
}

/** File access for agents that come through an API. They write in the working folder, and also read what was attached. */
export class Workshop {
  private mayWrite: boolean;

  constructor(
    private job: Job,
    private name: string,
  ) {
    this.mayWrite = job.access === 'edit';
  }

  async list(): Promise<string> {
    const entries = await readdir(this.job.folder, { recursive: true, withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(this.job.folder, path.join(entry.parentPath, entry.name)))
      .filter((file) => !/(^|[\\/])(node_modules|\.git)[\\/]/.test(file));
    return files.slice(0, 400).join('\n') || 'The folder is empty.';
  }

  async read(file: string): Promise<string> {
    const full = await inside([this.job.folder, ...this.job.reads], file);
    const { size } = await stat(full);
    if (size > 400_000) return 'This file is too large to read in one piece.';
    return readFile(full, 'utf8');
  }

  async write(file: string, content: string): Promise<string> {
    if (!this.mayWrite) await this.askToWrite(file);
    const full = await inside([this.job.folder], file);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
    return `Saved ${file}.`;
  }

  private async askToWrite(file: string): Promise<void> {
    const answer = await this.job.ask({
      title: `${this.name} wants to write a file`,
      file: path.resolve(this.job.folder, file),
      options: [ALLOW_ONCE, { id: 'always', label: 'Allow for this task', tone: 'always' }, DENY],
    });
    if (answer.optionId === 'always') this.mayWrite = true;
    else if (answer.optionId !== 'allow') throw new Error('The owner said no to writing this file.');
  }
}

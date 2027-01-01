import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Dropped } from '@shared/api';
import type { Attachment, Message } from '@shared/types';
import { Trouble } from './connect/connector';

/*
 * Files the owner attaches. Each message gets a folder with copies of its files, so an agent that is allowed
 * to read an attachment can't also read whatever sits next to it.
 */

const MAX_BYTES = 200_000_000;
const MAX_INLINE = 60_000;
const TEXT =
  /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html?|css|js|jsx|ts|tsx|py|rb|go|rs|java|kt|cs|c|h|cpp|php|sql|sh|ps1|toml|ini|log|srt|tex)$/i;

export class Given {
  constructor(private root: string) {}

  async copy(threadId: string, batch: string, files: Attachment[]): Promise<Attachment[]> {
    const folder = path.join(this.root, threadId, batch);
    return Promise.all(
      files.map(async ({ name, path: source }, index) => {
        const { size } = await stat(source);
        if (size > MAX_BYTES) {
          throw new Trouble({ title: `${name} is too large to attach`, fix: 'Choose the folder it is in as the working folder.' });
        }
        const twin = files.slice(0, index).some((other) => other.name === name);
        const target = path.join(folder, twin ? `${index + 1} ${name}` : name);
        await mkdir(folder, { recursive: true });
        await copyFile(source, target);
        return { name, path: target };
      }),
    );
  }

  forget(threadId = ''): Promise<void> {
    return rm(path.join(this.root, threadId), { recursive: true, force: true });
  }
}

export async function describeDrop(paths: string[]): Promise<Dropped> {
  const dropped: Dropped = { files: [] };
  for (const full of paths) {
    const info = await stat(full).catch(() => undefined);
    if (info?.isDirectory()) dropped.folder = full;
    else if (info) dropped.files.push({ path: full, name: path.basename(full) });
  }
  return dropped;
}

/** Folders an agent has to open to see these files. */
export function foldersOf(files: Attachment[] = []): string[] {
  return [...new Set(files.map((file) => path.dirname(file.path)))];
}

/** Lists files for an agent that can open them, and writes short text files out for one that can't. */
export async function present(files: Attachment[] = [], canOpen: boolean): Promise<string> {
  if (canOpen) return files.map((file) => `- ${file.path}`).join('\n');
  const parts = await Promise.all(
    files.map(async ({ name, path: full }) => {
      const size = TEXT.test(name) ? (await stat(full).catch(() => undefined))?.size : undefined;
      return size !== undefined && size <= MAX_INLINE
        ? `File ${name}:\n\n${await readFile(full, 'utf8')}`
        : `File ${name}: its contents can't be shown here. Only an agent that works with files can open it.`;
    }),
  );
  return parts.join('\n\n');
}

export async function withFiles(message: Message, canOpen: boolean): Promise<string> {
  const files = await present(message.attachments, canOpen);
  return files ? `${message.text}\n\n# Attached files\n${files}` : message.text;
}

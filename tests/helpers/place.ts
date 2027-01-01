import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';

/** An empty folder that is gone again when the test is over. */
export async function place(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), 'brahma-test-'));
  // On Windows, a folder can't go until the last program that worked in it has closed.
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  return folder;
}

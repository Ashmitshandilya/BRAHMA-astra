import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Keys } from '../src/main/keys';
import { vault } from './helpers/home';
import { place } from './helpers/place';

describe('API keys', () => {
  it('are kept, but never written down in the open', async () => {
    const file = path.join(await place(), 'keys.json');
    const keys = new Keys(file, vault);
    await keys.load();
    await keys.set('claude', 'sk-secret');
    expect(await readFile(file, 'utf8')).not.toContain('sk-secret');
    const later = new Keys(file, vault);
    await later.load();
    expect(later.get('claude')).toBe('sk-secret');
    await later.delete('claude');
    expect(await readFile(file, 'utf8')).toBe('{}');
  });

  it('are only remembered until Brahma closes when this PC cannot encrypt', async () => {
    const file = path.join(await place(), 'keys.json');
    const keys = new Keys(file, { ...vault, isAsyncEncryptionAvailable: async () => false });
    await keys.set('claude', 'sk-secret');
    expect(keys.get('claude')).toBe('sk-secret');
    await expect(readFile(file)).rejects.toThrow();
  });

  it('that another Windows account sealed are asked for again', async () => {
    const file = path.join(await place(), 'keys.json');
    const keys = new Keys(file, vault);
    await keys.set('claude', 'sk-secret');
    const other = new Keys(file, { ...vault, decryptStringAsync: async () => Promise.reject(new Error('no')) });
    await other.load();
    expect(other.has('claude')).toBe(false);
  });
});

import { readFile, writeFile } from 'node:fs/promises';

/** The part of Electron's safeStorage that is used here. */
export interface Vault {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(text: string): Promise<Buffer>;
  decryptStringAsync(data: Buffer): Promise<{ result: string }>;
}

/**
 * API keys, encrypted by Windows, so that only this account can read them.
 * If this PC cannot encrypt, a key is held in memory and forgotten when Brahma closes.
 */
export class Keys {
  private open = new Map<string, string>();
  private sealed: Record<string, string> = {};

  constructor(
    private file: string,
    private vault: Vault,
  ) {}

  async load(): Promise<void> {
    try {
      this.sealed = JSON.parse(await readFile(this.file, 'utf8')) as Record<string, string>;
    } catch {
      return; // No keys saved yet.
    }
    for (const [id, data] of Object.entries(this.sealed)) {
      try {
        const { result } = await this.vault.decryptStringAsync(Buffer.from(data, 'base64'));
        this.open.set(id, result);
      } catch {
        // Sealed by another Windows account. The owner will be asked for the key again.
      }
    }
  }

  get(id: string): string | undefined {
    return this.open.get(id);
  }

  /** The last four characters. A short key would give too much of itself away, so it shows none. */
  end(id: string): string | undefined {
    const key = this.open.get(id);
    return key && (key.length < 20 ? '' : key.slice(-4));
  }

  async set(id: string, key: string): Promise<void> {
    this.open.set(id, key);
    if (!(await this.vault.isAsyncEncryptionAvailable())) return;
    this.sealed[id] = (await this.vault.encryptStringAsync(key)).toString('base64');
    await this.save();
  }

  async delete(id: string): Promise<void> {
    this.open.delete(id);
    if (!(id in this.sealed)) return;
    delete this.sealed[id];
    await this.save();
  }

  private save(): Promise<void> {
    return writeFile(this.file, JSON.stringify(this.sealed), { mode: 0o600 });
  }
}

import { rm } from 'node:fs/promises';
import path from 'node:path';
import { MessageChannelMain, type UtilityProcess, utilityProcess, type WebContents } from 'electron';
import type { VoiceStatus } from '@shared/types';
import type { Bus } from '../bus';
import { toProblem, Trouble } from '../connect/connector';
import { install, isInstalled, MEGABYTES } from './pack';

/** How long the engine stays loaded after a call, so that calling back is instant. */
const KEEP_WARM_MS = 5 * 60_000;

/** Owns the voice models and the process that runs them. */
export class Voice {
  private now: VoiceStatus = { state: 'missing', progress: 0, megabytes: MEGABYTES };
  private engine?: UtilityProcess;
  private cooling?: NodeJS.Timeout;
  private download?: AbortController;

  constructor(
    private folder: string,
    private bus: Bus,
  ) {}

  async begin(): Promise<void> {
    if (await isInstalled(this.folder)) this.change({ state: 'ready', progress: 1 });
  }

  status(): VoiceStatus {
    return this.now;
  }

  private change(change: Partial<VoiceStatus>): void {
    this.now = { ...this.now, detail: undefined, ...change };
    this.bus.emit({ type: 'voice', voice: this.now });
  }

  install(): void {
    if (this.download) return;
    this.download = new AbortController();
    this.change({ state: 'installing', progress: 0 });
    let shown = 0;
    install(this.folder, this.download.signal, (share) => {
      if (share - shown < 0.005 && share < 1) return;
      shown = share;
      this.change({ progress: share });
    })
      .then(
        () => this.change({ state: 'ready', progress: 1 }),
        (error: unknown) => {
          if (this.download?.signal.aborted) return this.change({ state: 'missing', progress: 0 });
          const { title, fix } = toProblem(error, 'The download');
          this.change({ state: 'failed', detail: `${title}. ${fix}` });
        },
      )
      .finally(() => (this.download = undefined));
  }

  /** Stops a download, or takes the voice off this PC. */
  async remove(): Promise<void> {
    if (this.download) return this.download.abort(new Error('Stopped'));
    this.engine?.kill();
    await rm(this.folder, { recursive: true, force: true });
    this.change({ state: 'missing', progress: 0 });
  }

  /** Opens a direct line between the window and the engine. */
  async open(window: WebContents): Promise<void> {
    if (!this.engine && this.now.state === 'ready' && !(await isInstalled(this.folder))) this.change({ state: 'missing', progress: 0 });
    if (this.now.state !== 'ready') {
      throw new Trouble({ title: 'The voice isn’t installed yet', fix: `Download it once (${MEGABYTES} MB), then call again.` });
    }
    clearTimeout(this.cooling);
    this.engine ??= this.start(window);
    const { port1, port2 } = new MessageChannelMain();
    this.engine.postMessage('call', [port1]);
    window.postMessage('voice-line', null, [port2]);
  }

  private start(window: WebContents): UtilityProcess {
    const engine = utilityProcess.fork(path.join(import.meta.dirname, 'voice-engine.js'), [this.folder], { serviceName: 'Brahma voice' });
    engine.once('exit', (code) => {
      this.engine = undefined;
      if (code !== 0 && !window.isDestroyed()) window.postMessage('voice-lost', null);
    });
    return engine;
  }

  close(): void {
    clearTimeout(this.cooling);
    this.cooling = setTimeout(() => this.engine?.kill(), KEEP_WARM_MS);
  }
}

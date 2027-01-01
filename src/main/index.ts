import { appendFileSync, mkdirSync } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  app,
  type BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  net,
  Notification,
  safeStorage,
  shell,
  Tray,
} from 'electron';
import { API_METHODS, type Answer, type ApiMethod } from '@shared/api';
import { type BrahmaEvent, HEAD, type Settings } from '@shared/types';
import { createApi, type Desk } from './api';
import { Core } from './core';
import { toProblem, Trouble } from './connect/connector';
import { useFetch } from './connect/http';
import { Voice } from './voice/host';
import { claimProtocol, createWindow, isOurs, openLink, servePages } from './window';

const resource = (name: string) =>
  path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources'), name);

let window: BrowserWindow;
let tray: Tray | undefined;
let leaving = false;

app.setAppUserModelId('app.brahma.desktop');
claimProtocol();

if (app.requestSingleInstanceLock()) {
  void app.whenReady().then(start).catch(giveUp);
} else {
  app.quit();
}

/** Problems nobody caught are kept in a log file, so they can be looked into later. */
function note(error: unknown): void {
  const folder = app.getPath('logs');
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  try {
    mkdirSync(folder, { recursive: true });
    appendFileSync(path.join(folder, 'brahma.log'), `${new Date().toISOString()} ${text}\n`);
  } catch {
    // The disk is full, so there is nowhere to write to.
  }
}

/** Without this, a Brahma that can't start would sit there unseen. */
function giveUp(error: unknown): void {
  note(error);
  dialog.showErrorBox('Brahma can’t start', `${toProblem(error, 'Brahma').fix}\n\nMore about it is in ${app.getPath('logs')}.`);
  app.exit(1);
}

function show(): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function start(): Promise<void> {
  process.on('uncaughtException', note);
  process.on('unhandledRejection', note);
  useFetch((input, init) => net.fetch(input as string, init));
  servePages();

  const data = app.getPath('userData');
  const places = { data, work: path.join(app.getPath('documents'), 'Brahma'), starters: resource('skills') };
  const core = new Core(places, safeStorage, 'Raven');
  const voice = new Voice(path.join(data, 'voice'), core.bus);
  await Promise.all([core.begin(), voice.begin()]);

  window = createWindow(resource('icon.ico'));
  app.on('second-instance', show);

  const api = createApi(core, createDesk(voice));
  const methods = new Set<string>(API_METHODS);
  const carryOut = async (method: ApiMethod, args: unknown[]): Promise<Answer> => {
    try {
      const value = await (api[method] as (...args: unknown[]) => unknown)(...args);
      return { ok: true, value };
    } catch (error) {
      if (!(error instanceof Trouble)) note(error);
      return { ok: false, problem: toProblem(error, 'Brahma') };
    }
  };

  // Answers and events leave through one door, so the window hears of everything in the order in which it happened.
  const say = (channel: 'answer' | 'event', ...words: unknown[]) => {
    if (!window.isDestroyed()) window.webContents.send(channel, ...words);
  };
  ipcMain.on('call', async ({ senderFrame }, id: string, method: ApiMethod, args: unknown[]) => {
    if (isOurs(senderFrame, window) && methods.has(method)) say('answer', id, await carryOut(method, args));
  });
  const tell = (event: BrahmaEvent) => say('event', event);
  core.bus.on(tell);
  core.bus.on((event) => notify(event, core, tell));
  followSettings(core, tell);
  // Started together with Windows, Brahma waits next to the clock.
  if (!(process.argv.includes('--hidden') && tray)) window.once('ready-to-show', () => window.show());

  window.on('close', (event) => {
    if (leaving) return;
    event.preventDefault();
    // Hiding needs the icon next to the clock, or nobody would know that Brahma is still there.
    if (core.preferences.get().keepInTray && tray) window.hide();
    else void leave(core);
  });
  // A request to quit that doesn't come from Brahma's own menu goes the same careful way.
  app.on('before-quit', (event) => {
    if (leaving) return;
    event.preventDefault();
    void leave(core);
  });
  window.on('closed', () => app.quit());

  // Agents go on working when the page breaks down, so it only has to come back. Not at once, if it keeps breaking down.
  let brokeAt = 0;
  window.webContents.on('render-process-gone', (_, { reason }) => {
    if (reason === 'clean-exit') return;
    note(`The page broke down: ${reason}`);
    void api.closeVoice();
    const again = () => window.isDestroyed() || window.webContents.reload();
    setTimeout(again, Date.now() - brokeAt > 10_000 ? 0 : 10_000);
    brokeAt = Date.now();
  });
}

function createDesk(voice: Voice): Desk {
  return {
    version: app.getVersion(),
    voice: {
      status: () => voice.status(),
      install: () => voice.install(),
      remove: () => voice.remove(),
      async open() {
        await voice.open(window.webContents);
        // A call goes on while the window is behind others or minimised.
        window.webContents.setBackgroundThrottling(false);
      },
      close() {
        voice.close();
        window.webContents.setBackgroundThrottling(true);
      },
    },
    async pickFolder(title) {
      const { filePaths } = await dialog.showOpenDialog(window, { title, properties: ['openDirectory', 'createDirectory'] });
      return filePaths[0] ?? null;
    },
    async pickFiles() {
      return (await dialog.showOpenDialog(window, { title: 'Attach files', properties: ['openFile', 'multiSelections'] })).filePaths;
    },
    async pickSave(name) {
      const defaultPath = path.join(app.getPath('documents'), name);
      return (await dialog.showSaveDialog(window, { title: 'Save everything', defaultPath })).filePath || null;
    },
    save: (file, text) => writeFile(file, text),
    /** Opens folders. A file is only ever shown where it lies, never run. */
    async show(target) {
      const info = await stat(target).catch(() => undefined);
      if (!info) throw new Trouble({ title: 'That isn’t there', fix: 'It hasn’t been made yet, or it was moved.' });
      if (info.isDirectory()) await shell.openPath(target);
      else shell.showItemInFolder(path.normalize(target)); // Explorer only finds paths with backslashes.
    },
    openLink,
    copy: (text) => clipboard.writeText(text),
  };
}

/** Lets the owner know about something important while they are doing something else. */
function notify(event: BrahmaEvent, core: Core, tell: (event: BrahmaEvent) => void): void {
  if (window.isFocused()) return;
  const say = (title: string, body: string, channel: string, threadId: string) => {
    const notification = new Notification({ title, body, icon: resource('icon.png') });
    notification.on('click', () => {
      show();
      tell({ type: 'go', channel, threadId });
    });
    notification.show();
  };
  if (event.type === 'approval') {
    const { agentId, threadId, title, detail = '' } = event.approval;
    say(title, detail.slice(0, 200), agentId, threadId);
  } else if (event.type === 'message' && event.message.digest && event.message.state === 'done') {
    const { missionId, threadId, text } = event.message;
    say(`${core.missions.find(missionId)?.title} is done`, text.replace(/[*_#`]/g, '').slice(0, 200), HEAD, threadId);
  }
}

/** Keeps Windows in line with the settings: the shortcut, the tray and starting at sign-in. */
function followSettings(core: Core, tell: (event: BrahmaEvent) => void): void {
  let before: Partial<Settings> = {};
  const summon = (call: boolean) => {
    show();
    tell({ type: 'go', channel: HEAD, call });
  };
  const apply = (settings: Settings) => {
    const { shortcut, openAtLogin, keepInTray } = before;
    before = settings;
    if (settings.openAtLogin !== openAtLogin && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: settings.openAtLogin, args: ['--hidden'] });
    }
    if (settings.keepInTray !== keepInTray) {
      tray?.destroy();
      tray = settings.keepInTray ? createTray(core, summon) : undefined;
    }
    if (settings.shortcut !== shortcut) {
      globalShortcut.unregisterAll();
      if (settings.shortcut && !globalShortcut.register(settings.shortcut, () => summon(false))) {
        throw new Trouble({ title: 'Another program uses that shortcut', fix: 'Press different keys, and they will bring Brahma up.' });
      }
    }
  };
  try {
    apply(core.preferences.get());
  } catch (error) {
    note(error); // Brahma works without a shortcut, too.
  }
  core.bus.on((event) => {
    if (event.type === 'settings') apply(event.settings);
  });
}

function createTray(core: Core, summon: (call: boolean) => void): Tray {
  const icon = new Tray(resource('tray.ico'));
  icon.setToolTip('Brahma');
  icon.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Brahma', click: () => show() },
      { label: 'Call Brahma', click: () => summon(true) },
      { type: 'separator' },
      { label: 'Quit', click: () => void leave(core) },
    ]),
  );
  icon.on('click', () => show());
  return icon;
}

/** Quits, after a warning when agents are still at work. */
async function leave(core: Core): Promise<void> {
  if (core.missions.busy) {
    show();
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      message: 'Agents are still working',
      detail: 'If you quit now, their work stops. You can pick it up again next time.',
      buttons: ['Keep working', 'Quit'],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 0) return;
  }
  leaving = true;
  await core.end();
  app.quit();
}

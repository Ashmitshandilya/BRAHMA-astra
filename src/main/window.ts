import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, Menu, type MenuItemConstructorOptions, protocol, session, shell } from 'electron';

const ORIGIN = 'app://brahma';
const PAGES = path.join(import.meta.dirname, '../renderer');
const DEV_URL = process.env.ELECTRON_RENDERER_URL;

const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
};

/** Has to run before the app is ready. */
export function claimProtocol(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  ]);
}

/** Serves the window's files from inside the app, and nothing else. */
export function servePages(): void {
  protocol.handle('app', async ({ url }) => {
    const { host, pathname } = new URL(url);
    const file = path.normalize(path.join(PAGES, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
    if (host !== 'brahma' || !file.startsWith(PAGES + path.sep)) return new Response(null, { status: 404 });
    try {
      const headers = {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'content-security-policy': POLICY,
        'x-content-type-options': 'nosniff',
      };
      return new Response(new Uint8Array(await readFile(file)), { headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  const { defaultSession } = session;
  // Without this, Electron fetches a dictionary from Google on every start.
  defaultSession.setSpellCheckerEnabled(false);
  defaultSession.setSpellCheckerLanguages([]);
  // The microphone is the only thing the window may ask for, and only for a call.
  defaultSession.setPermissionRequestHandler((_, permission, answer, details) => {
    const types = 'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
    answer(permission === 'media' && types.every((type) => type === 'audio'));
  });
  defaultSession.setPermissionCheckHandler((_, permission, _origin, details) => permission === 'media' && details.mediaType === 'audio');
}

export function createWindow(icon: string): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1020,
    minHeight: 660,
    show: false,
    icon,
    title: 'Brahma',
    backgroundColor: '#04060b',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#a9afc4', height: 44 },
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('context-menu', (_, { isEditable, selectionText, editFlags }) => {
    const write: MenuItemConstructorOptions[] = [
      { role: 'cut', label: 'Cut', enabled: editFlags.canCut },
      { role: 'copy', label: 'Copy', enabled: editFlags.canCopy },
      { role: 'paste', label: 'Paste', enabled: editFlags.canPaste },
      { role: 'selectAll', label: 'Select all' },
    ];
    if (isEditable) Menu.buildFromTemplate(write).popup({ window });
    else if (selectionText.trim()) Menu.buildFromTemplate([{ role: 'copy', label: 'Copy' }]).popup({ window });
  });
  void window.loadURL(DEV_URL ?? `${ORIGIN}/`);
  return window;
}

/** True when a call really comes from Brahma's own page. */
export function isOurs(frame: Electron.WebFrameMain | null, window: BrowserWindow): boolean {
  return frame !== null && frame === window.webContents.mainFrame && new URL(frame.url).origin === new URL(DEV_URL ?? ORIGIN).origin;
}

const OUTSIDE = new Set(['https:', 'http:', 'mailto:']);

/** Pages open in the browser and addresses in the mail program. Nothing else leaves the window. */
export function openLink(url: string): void {
  const link = URL.parse(url);
  if (link && OUTSIDE.has(link.protocol)) void shell.openExternal(link.href);
}

import { type ChildProcess, type SpawnOptions, execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { spawn } from 'cross-spawn';

const windows = process.platform === 'win32';

/** Folders the official installers use. A freshly installed program may not be on PATH yet. */
function installFolders(): string[] {
  const home = homedir();
  if (!windows) return [path.join(home, '.local/bin'), '/usr/local/bin', '/opt/homebrew/bin'];
  const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
  const roaming = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
  return [
    path.join(home, '.local', 'bin'),
    path.join(local, 'Programs', 'muse'),
    path.join(local, 'Programs', 'OpenAI', 'Codex', 'bin'),
    path.join(local, 'Programs', 'Ollama'),
    path.join(local, 'Microsoft', 'WinGet', 'Links'),
    path.join(roaming, 'npm'),
  ];
}

/** Full path of a program, or undefined when it is not installed. */
export async function findProgram(name: string): Promise<string | undefined> {
  const endings = windows ? ['.exe', '.cmd', '.bat'] : [''];
  const names = path.extname(name) && windows ? [name] : endings.map((ending) => name + ending);
  const folders = path.isAbsolute(name)
    ? ['']
    : [...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean), ...installFolders()];
  for (const folder of folders) {
    for (const file of names) {
      const full = folder ? path.join(folder, file) : file;
      try {
        await access(full, windows ? constants.F_OK : constants.X_OK);
        return full;
      } catch {
        // Not here. Keep looking.
      }
    }
  }
  return undefined;
}

/** Starts a program without a console window. Handles .cmd launchers on Windows. */
export function start(program: string, args: string[], options: SpawnOptions = {}): ChildProcess {
  return spawn(program, args, { windowsHide: true, detached: !windows, ...options });
}

/** Ends a program and everything it started. */
export function endTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (windows) {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill();
  }
}

export interface Finished {
  code: number | null;
  out: string;
  err: string;
}

/** Runs a short command to the end and collects what it printed. */
export function capture(program: string, args: string[], timeoutMs = 15_000): Promise<Finished> {
  return new Promise((resolve) => {
    const child = start(program, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => endTree(child), timeoutMs);
    const finish = (code: number | null) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    };
    child.stdout?.on('data', (data) => (out += data));
    child.stderr?.on('data', (data) => (err += data));
    child.on('error', (error) => {
      err += error.message;
      finish(null);
    });
    child.on('close', finish);
  });
}

/** Calls back once for each JSON message in a stream that has one per line. Anything else is skipped. */
export function eachMessage<T>(stream: NodeJS.ReadableStream, onMessage: (message: T) => void): void {
  eachLine(stream, (line) => {
    let message: T;
    try {
      message = JSON.parse(line) as T;
    } catch {
      return; // Not part of the protocol.
    }
    onMessage(message);
  });
}

function eachLine(stream: NodeJS.ReadableStream, onLine: (line: string) => void): void {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    rest += chunk;
    let end: number;
    while ((end = rest.indexOf('\n')) >= 0) {
      const line = rest.slice(0, end).trim();
      rest = rest.slice(end + 1);
      if (line) onLine(line);
    }
  });
  stream.on('end', () => {
    if (rest.trim()) onLine(rest.trim());
  });
}

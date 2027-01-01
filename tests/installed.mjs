/*
 * Opens an installed Brahma the way its owner would for the first time: plays the demo task from start to
 * finish, installs the voice, makes a call and adds an AI with its API key. Then it starts Brahma again and
 * asks that AI something, because the key has to be there still. Takes a picture of every stage.
 *
 *   node tests/installed.mjs <Brahma.exe> <folder for the pictures>
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const [program, pictures] = process.argv.slice(2);
await mkdir(pictures, { recursive: true });
const data = await mkdtemp(path.join(tmpdir(), 'brahma-'));

let port = 9410;

/** Starts Brahma, hands its window to the visitor, and ends it again. */
async function open(visit) {
  port++;
  const brahma = spawn(
    program,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${data}`,
      // A test machine has no microphone.
      '--use-fake-device-for-media-stream',
    ],
    { stdio: 'inherit' },
  );
  const ended = once(brahma, 'exit');
  try {
    const browser = await connect(brahma);
    const [context] = browser.contexts();
    const page = context.pages()[0] ?? (await context.waitForEvent('page'));
    // A PC without a graphics card draws slowly, above all during a call.
    page.setDefaultTimeout(120_000);
    page.on('pageerror', (error) => console.error(error));
    await visit({
      page,
      see: (text, seconds = 20) => page.getByText(text).first().waitFor({ timeout: seconds * 1000 }),
      press: (name) => page.getByRole('button', { name }).first().click(),
      picture: async (name) => {
        await sleep(3000); // The scene takes a moment to come to rest.
        const began = Date.now();
        await page.screenshot({ path: path.join(pictures, `${name}.png`) });
        console.log(`${name}, taken in ${((Date.now() - began) / 1000).toFixed(1)} s`);
      },
    });
    await browser.close();
  } finally {
    brahma.kill();
    await ended;
  }
}

async function connect(brahma) {
  for (let tries = 60; ; tries--) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch (error) {
      if (tries === 0 || brahma.exitCode !== null) throw error;
      await sleep(1000);
    }
  }
}

/** A service that only answers those who have its key. */
const KEY = 'sk-made-up-0123456789-k3Qd';
const service = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${KEY}`) return response.writeHead(401).end();
  if (request.url.endsWith('/models')) return response.end('{"data":[{"id":"stand-in"}]}');
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.end('data: {"choices":[{"delta":{"content":"The key works."}}]}\n\ndata: [DONE]\n\n');
});
await once(service.listen(0, '127.0.0.1'), 'listening');

try {
  await open(async ({ page, see, press, picture }) => {
    await see('This is Brahma');
    await picture('1-hello');
    await press('Begin');
    await see('Meet your agents');
    await picture('2-agents');
    await press('Look around');

    const task = page.getByRole('textbox', { name: 'Give Brahma a task' });
    await task.waitFor();
    await picture('3-hub');
    await task.fill('Compare three standing desks and write a one-page brief.');
    await task.press('Enter');
    await see('Shall I play it through?');
    await picture('4-plan');
    await press('Go ahead');
    await see('That was the demo from start to finish', 60);
    await picture('5-report');

    await press('Call Brahma');
    await press('Download the voice');
    // The call opens by itself once the voice is here. When the server with the voice is busy, its owner would try again later.
    const listening = page.getByText('Listening').first();
    const again = page.getByRole('button', { name: 'Try the download again' });
    for (let tries = 5; ; tries--) {
      await listening.or(again).waitFor({ timeout: 400_000 });
      if (await listening.isVisible()) break;
      if (tries === 0) throw new Error('The voice cannot be downloaded right now.');
      await sleep(60_000);
      await again.click();
    }
    await picture('6-call');
    await press('Hang up');

    await press('API keys');
    await press('Add it with its address');
    await page.getByLabel('Name', { exact: true }).fill('Workshop');
    await page.getByLabel('Address', { exact: true }).fill(`http://127.0.0.1:${service.address().port}/v1`);
    await press('Add Workshop');
    const key = page.getByLabel('API key for Workshop');
    await key.fill(KEY);
    await key.press('Enter');
    await see('Workshop is connected');
    await page.keyboard.press('Escape');
    await press('API keys');
    await see('In use');
    await picture('7-keys');
  });

  for (const entry of await readdir(data, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if ((await readFile(file)).includes(KEY)) throw new Error(`The key can be read in ${file}.`);
  }

  await open(async ({ page, see, press, picture }) => {
    await press('Workshop');
    const box = page.getByRole('textbox', { name: 'Message Workshop' });
    await box.fill('Are you there?');
    await box.press('Enter');
    await see('The key works.');
    await picture('8-again');
  });
} finally {
  service.close();
}

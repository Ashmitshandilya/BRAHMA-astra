/*
 * Opens an installed Brahma the way its owner would for the first time, plays the demo task from start to
 * finish, installs the voice and makes a call. Takes a picture of every stage.
 *
 *   node tests/installed.mjs <Brahma.exe> <folder for the pictures>
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const [program, pictures] = process.argv.slice(2);
const PORT = 9410;
await mkdir(pictures, { recursive: true });

const brahma = spawn(
  program,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${await mkdtemp(path.join(tmpdir(), 'brahma-'))}`,
    // A test machine has no microphone.
    '--use-fake-device-for-media-stream',
  ],
  { stdio: 'inherit' },
);

async function connect() {
  for (let tries = 60; ; tries--) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    } catch (error) {
      if (tries === 0 || brahma.exitCode !== null) throw error;
      await sleep(1000);
    }
  }
}

try {
  const browser = await connect();
  const [context] = browser.contexts();
  const page = context.pages()[0] ?? (await context.waitForEvent('page'));
  page.on('pageerror', (error) => console.error(error));
  const see = (text, seconds = 20) => page.getByText(text).first().waitFor({ timeout: seconds * 1000 });
  const press = (name) => page.getByRole('button', { name }).first().click();
  const picture = async (name) => {
    await sleep(3000); // The scene takes a moment to come to rest.
    await page.screenshot({ path: path.join(pictures, `${name}.png`) });
    console.log(name);
  };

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
  await browser.close();
} finally {
  brahma.kill();
}

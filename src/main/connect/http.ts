import { oneLine, Trouble } from './connector';

/** Electron's own fetch follows the PC's proxy and certificates, so the app swaps it in at start. */
let fetcher: typeof fetch = (...args) => fetch(...args);

export function useFetch(replacement: typeof fetch): void {
  fetcher = replacement;
}

export function currentFetch(): typeof fetch {
  return fetcher;
}

export async function request(url: string, init: RequestInit, name: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetcher(url, init);
  } catch (error) {
    if (init.signal?.aborted) throw init.signal.reason;
    throw new Trouble({
      title: `${name} can’t be reached`,
      fix: `Nothing answered at ${new URL(url).origin}. Check that this PC is online and, if it is a server of your own, that it is running.`,
      action: 'retry',
    });
  }
  if (!response.ok) throw await refusal(response, name);
  return response;
}

async function refusal(response: Response, name: string): Promise<Trouble> {
  const body = await response.text().catch(() => '');
  let message = body;
  try {
    // Google puts its errors in a list of one.
    const [parsed] = [JSON.parse(body) as { error?: string | { message?: string }; message?: string }].flat();
    const error = typeof parsed?.error === 'string' ? parsed.error : parsed?.error?.message;
    message = error ?? parsed?.message ?? body;
  } catch {
    // Not JSON. The plain text is good enough.
  }
  return serviceTrouble(response.status, message, name);
}

/** The same few failures happen with every provider, so they get the same plain words. */
export function serviceTrouble(status: number | undefined, message: string, name: string): Trouble {
  // Some speak of billing even when the limit is over in a minute. Then they also say when.
  const passes = /(retry|try again) (in|after) /i.test(message);
  if (status === 402 || (!passes && /insufficient.?(quota|balance)|\bcredits?\b|billing/i.test(message))) {
    return new Trouble({
      title: `The ${name} account has no credit left`,
      fix: 'Add credit on the provider’s site, or connect this agent another way.',
      action: 'connect',
    });
  }
  // Google and xAI call a wrong key a bad request.
  if (status === 401 || status === 403 || (status === 400 && /api key/i.test(message))) {
    return new Trouble({
      title: `${name} didn’t accept the key`,
      fix: 'Check that all of it was copied, or make a new one.',
      action: 'connect',
    });
  }
  if (status === 404) {
    return new Trouble({
      title: `${name} doesn’t have that model`,
      fix: oneLine(message, 300) || 'Pick another model in the connection panel.',
      action: 'connect',
    });
  }
  if (status === 429) {
    return new Trouble({ title: `${name} is busy or over its limit`, fix: 'Wait a moment, then try again.', action: 'retry' });
  }
  return new Trouble({ title: `${name} sent back an error`, fix: oneLine(message, 300) || `Error ${status}.`, action: 'retry' });
}

/** The data part of each server-sent event. */
export async function* serverEvents(response: Response): AsyncGenerator<string> {
  for await (const line of lines(response)) {
    if (line.startsWith('data:')) yield line.slice(5).trim();
  }
}

export async function* lines(response: Response): AsyncGenerator<string> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    rest += value;
    const parts = rest.split('\n');
    rest = parts.pop()!;
    for (const part of parts) if (part.trim()) yield part.trim();
  }
  if (rest.trim()) yield rest.trim();
}

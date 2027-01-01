import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

interface Said {
  role: string;
  content: string;
}

export interface Ask {
  model: string;
  messages: Said[];
  /** The system prompt and the last message, which is what most tests look at. */
  system: string;
  last: string;
}

type Reply = string | { status: number; message: string } | { cutOff: string };

/** A stand-in for any service that speaks the OpenAI format. */
export class Service {
  readonly asks: Ask[] = [];
  private server: Server;

  /** With a key, it turns everyone else away the way xAI does. */
  constructor(private reply: (ask: Ask) => Reply | Promise<Reply>, key?: string) {
    this.server = createServer(async (request, response) => {
      if (key && request.headers.authorization !== `Bearer ${key}`) {
        response.writeHead(400, { 'content-type': 'application/json' });
        return response.end(JSON.stringify({ code: 'invalid-argument', error: 'Incorrect API key provided.' }));
      }
      if (request.url?.endsWith('/models')) {
        response.setHeader('content-type', 'application/json');
        return response.end(JSON.stringify({ data: [{ id: 'old', created: 1 }, { id: 'text-embedding-9', created: 9 }, { id: 'new', created: 5 }] }));
      }
      const body = JSON.parse(await read(request)) as { model: string; messages: Said[] };
      const ask = { ...body, system: body.messages[0]!.content, last: body.messages.at(-1)!.content };
      this.asks.push(ask);
      const reply = await this.reply(ask);
      if (typeof reply === 'object' && 'status' in reply) {
        response.writeHead(reply.status, { 'content-type': 'application/json' });
        return response.end(JSON.stringify({ error: { message: reply.message } }));
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const text = typeof reply === 'string' ? reply : reply.cutOff;
      for (let at = 0; at < text.length; at += 7) {
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(at, at + 7) } }] })}\n\n`);
      }
      if (typeof reply !== 'string') return response.destroy();
      response.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 11, completion_tokens: 7 } })}\n\n`);
      response.end('data: [DONE]\n\n');
    });
  }

  async open(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
}

export async function read(request: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of request) body += String(chunk);
  return body;
}

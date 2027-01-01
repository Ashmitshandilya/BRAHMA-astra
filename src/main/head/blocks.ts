import type { Move } from '@shared/types';

/*
 * Brahma's brain answers in plain text and, when something has to happen, adds a fenced block such as
 * ```brahma-plan. The text is shown as it arrives. The blocks are held back and acted on.
 * Plain text with fences works with every model, large or small, so the brain can be swapped freely.
 */

export interface PlannedStep {
  id: string;
  agent: string;
  title: string;
  why?: string;
  brief: string;
  after: string[];
  skills: string[];
}

export interface Plan {
  title: string;
  steps: PlannedStep[];
}

export interface Act {
  do: 'start' | 'stop' | 'retry' | 'skip';
  step?: string;
}

export interface Blocks {
  plan?: Plan;
  act?: Act;
  moves: Move[];
  remember: string[];
  /** Name of a skill the brain wants to read before it goes on. */
  open?: string;
  /** Set when a plan was written but can't be read, so it can be asked for again. */
  broken?: string;
}

interface RawBlock {
  kind: string;
  text: string;
}

const FENCE = /^\s*```+\s*([\w-]*)\s*$/;

/** Splits a streaming answer into what is said and what has to be done. */
export class BlockReader {
  private line = '';
  private shown = 0;
  private block?: RawBlock;
  private blocks: RawBlock[] = [];

  constructor(private onText: (text: string) => void) {}

  push(chunk: string): void {
    for (const part of chunk.split(/(\n)/)) {
      if (part === '\n') this.endLine();
      else this.grow(part);
    }
  }

  private grow(part: string): void {
    this.line += part;
    // A line that may turn into a fence waits until it is complete.
    if (this.block || /^\s*(`|$)/.test(this.line)) return;
    this.onText(this.line.slice(this.shown));
    this.shown = this.line.length;
  }

  private endLine(): void {
    const fence = FENCE.exec(this.line);
    if (this.block) {
      if (fence) this.closeBlock();
      else this.block.text += `${this.line}\n`;
    } else if (fence && /^(brahma-|json$)/.test(fence[1]!)) {
      this.block = { kind: fence[1]!, text: '' };
    } else {
      this.onText(`${this.line.slice(this.shown)}\n`);
    }
    this.line = '';
    this.shown = 0;
  }

  private closeBlock(): void {
    const block = this.block!;
    this.block = undefined;
    // Small models sometimes label the plan as plain JSON. Any other JSON is part of the answer.
    if (block.kind === 'json') {
      const value = looseJson(block.text);
      if (isRecord(value) && Array.isArray(value.steps)) block.kind = 'brahma-plan';
      else if (isRecord(value) && Array.isArray(value.moves)) block.kind = 'brahma-next';
      else return this.onText(`\`\`\`json\n${block.text}\`\`\`\n`);
    }
    this.blocks.push(block);
  }

  end(): Blocks {
    if (this.line) this.endLine();
    if (this.block) this.closeBlock();
    return readBlocks(this.blocks);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads JSON the way people and small models write it: with stray commas, curly quotes or words around it. */
export function looseJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return undefined;
  const body = text.slice(start, end + 1);
  for (const attempt of [body, body.replace(/,(\s*[}\]])/g, '$1'), body.replace(/[“”]/g, '"').replace(/,(\s*[}\]])/g, '$1')]) {
    try {
      return JSON.parse(attempt);
    } catch {
      // Try the next repair.
    }
  }
  return undefined;
}

const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

function readPlan(value: unknown): Plan | undefined {
  if (!isRecord(value) || !Array.isArray(value.steps)) return undefined;
  const steps = value.steps.filter(isRecord).map(
    (step, index): PlannedStep => ({
      id: text(step.id) || String(index + 1),
      agent: text(step.agent),
      title: text(step.title),
      why: text(step.why) || undefined,
      brief: text(step.brief) || text(step.title),
      after: list(step.after),
      skills: list(step.skills),
    }),
  );
  const usable = steps.filter((step) => step.title);
  if (usable.length === 0) return undefined;
  return { title: text(value.title) || usable[0]!.title, steps: usable };
}

function readBlocks(raw: RawBlock[]): Blocks {
  const blocks: Blocks = { moves: [], remember: [] };
  for (const { kind, text: body } of raw) {
    const value = looseJson(body);
    if (kind === 'brahma-plan') {
      blocks.plan = readPlan(value);
      if (!blocks.plan) blocks.broken = body;
    }
    if (!isRecord(value)) continue;
    if (kind === 'brahma-next' && Array.isArray(value.moves)) {
      blocks.moves = value.moves
        .filter(isRecord)
        .map((move) => ({ label: text(move.label), say: text(move.say) || text(move.label) }))
        .filter((move) => move.label)
        .slice(0, 3);
    }
    if (kind === 'brahma-remember') blocks.remember.push(...list(value.notes));
    if (kind === 'brahma-open') blocks.open = text(value.skill) || undefined;
    if (kind === 'brahma-do') {
      const act = text(value.do);
      if (act === 'start' || act === 'stop' || act === 'retry' || act === 'skip') {
        blocks.act = { do: act, step: text(value.step) || undefined };
      }
    }
  }
  return blocks;
}

import { describe, expect, it } from 'vitest';
import { BlockReader, looseJson } from '../src/main/head/blocks';

function readIn(text: string, size: number) {
  let said = '';
  const reader = new BlockReader((part) => (said += part));
  for (let at = 0; at < text.length; at += size) reader.push(text.slice(at, at + size));
  return { blocks: reader.end(), said };
}

const PLAN = `I'll have Muse look into it first.

\`\`\`brahma-plan
{"title": "Desks", "steps": [
  {"id": "a", "agent": "muse", "title": "Compare desks", "brief": "Compare three.", "after": [], "skills": ["compare-options"]},
  {"id": "b", "agent": "claude", "title": "Write the brief", "brief": "One page.", "after": ["a"]}
]}
\`\`\`
Shall I begin?`;

describe('reading an answer', () => {
  it.each([1, 2, 3, 7, 64, 5000])('separates speech from the plan in pieces of %i', (size) => {
    const { blocks, said } = readIn(PLAN, size);
    expect(said.trim()).toBe("I'll have Muse look into it first.\n\nShall I begin?");
    expect(blocks.plan).toMatchObject({
      title: 'Desks',
      steps: [
        { id: 'a', agent: 'muse', skills: ['compare-options'], after: [] },
        { id: 'b', agent: 'claude', after: ['a'] },
      ],
    });
  });

  it('leaves ordinary code blocks in the answer', () => {
    const text = 'Try this:\n\n```js\nconsole.log(1)\n```\nDone.';
    expect(readIn(text, 4).said.trim()).toBe(text);
  });

  it('takes a plan that a small model labelled as plain JSON', () => {
    const { blocks, said } = readIn('Here.\n```json\n{"title":"T","steps":[{"title":"One","agent":"gemma"}]}\n```', 5);
    expect(blocks.plan?.steps[0]).toMatchObject({ id: '1', title: 'One', brief: 'One' });
    expect(said.trim()).toBe('Here.');
  });

  it('keeps other JSON as part of the answer', () => {
    const text = '```json\n{"colour": "blue"}\n```';
    expect(readIn(text, 3).said.trim()).toBe(text);
  });

  it('reads a block that was never closed', () => {
    expect(readIn('```brahma-do\n{"do": "stop"}', 6).blocks.act).toEqual({ do: 'stop', step: undefined });
  });

  it('reports a plan it cannot read, so it can be asked for again', () => {
    const { blocks } = readIn('```brahma-plan\n{"title": "T", "steps": [{]}\n```', 9);
    expect(blocks.plan).toBeUndefined();
    expect(blocks.broken).toContain('"steps"');
  });

  it('collects notes, moves and a skill to open', () => {
    const { blocks } = readIn(
      '```brahma-remember\n{"notes": ["Likes short answers"]}\n```\n```brahma-next\n{"moves": [{"label": "Go on"}, {"say": "no label"}]}\n```\n```brahma-open\n{"skill": "find-leads"}\n```',
      11,
    );
    expect(blocks).toMatchObject({ remember: ['Likes short answers'], moves: [{ label: 'Go on', say: 'Go on' }], open: 'find-leads' });
  });

  it('forgives stray commas, curly quotes and words around the JSON', () => {
    expect(looseJson('Sure: {"a": [1, 2,],} done')).toEqual({ a: [1, 2] });
    expect(looseJson('{“a”: “b”}')).toEqual({ a: 'b' });
    expect(looseJson('nothing here')).toBeUndefined();
  });
});

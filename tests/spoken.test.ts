import { describe, expect, it } from 'vitest';
import type { Agent, Approval } from '@shared/types';
import { trailsOff, unwound } from '../src/main/voice/ear';
import { fixNames, isEcho, isNodding, optionFor, Reader, speakable } from '../src/renderer/call/spoken';

describe('reading an answer aloud', () => {
  it('hands out each sentence once, as soon as it is complete', () => {
    const reader = new Reader();
    expect(reader.next('Muse looks at the', false)).toEqual([]);
    expect(reader.next('Muse looks at the market first. Then Cla', false)).toEqual(['Muse looks at the market first.']);
    expect(reader.next('Muse looks at the market first. Then Claude writes it up.', false)).toEqual([]);
    expect(reader.next('Muse looks at the market first. Then Claude writes it up.', true)).toEqual(['Then Claude writes it up.']);
    expect(reader.next('Muse looks at the market first. Then Claude writes it up.', true)).toEqual([]);
  });

  it('doesn’t stop at a decimal point, an abbreviation or a list number', () => {
    const text = 'It costs 3.5 lakh, e.g. for the desk. 1. Order it today.\n2. Pay later.';
    expect(new Reader().next(text, true)).toEqual(['It costs 3.5 lakh, e.g. for the desk.', 'Order it today.', 'Pay later.']);
  });

  it('leaves out code, tables and signs made for the eye', () => {
    const text = '## Result\nThe **oak** desk wins 🎉, see [the page](https://x.y).\n\n```js\nlet a = 1. \n```\n| a | b |\n|---|---|\nThat’s it.';
    expect(new Reader().next(text, true)).toEqual(['Result', 'The oak desk wins, see the page.', 'That’s it.']);
    expect(speakable('- `npm start` at https://a.b/c')).toBe('npm start at a link');
  });

  it('waits for the end of a code block that is still being written', () => {
    const reader = new Reader();
    expect(reader.next('Here:\n```js\nconst a = 1;\n', false)).toEqual(['Here:']);
    expect(reader.next('Here:\n```js\nconst a = 1;\n```\nDone. ', false)).toEqual(['Done.']);
  });

  it('starts a very long sentence before it has ended', () => {
    const long = `${'The first part goes on for a while and then some, '.repeat(5)}and it never stops`;
    const [first] = new Reader().next(long, false);
    expect(first!.length).toBeLessThan(221);
    expect(first!.endsWith(',')).toBe(true);
  });
});

describe('listening', () => {
  it('knows its own voice', () => {
    const saying = 'Muse has reported, and the oak desk looks strongest. Shall I start?';
    expect(isEcho('and the oak desk looks strong', saying)).toBe(true);
    expect(isEcho('reported and', saying)).toBe(true);
    expect(isEcho('no wait, take the other one', saying)).toBe(false);
    expect(isEcho('stop', saying)).toBe(false);
    expect(isEcho('', saying)).toBe(true);
  });

  it('tells nodding from answering', () => {
    for (const sound of ['mm-hmm', 'Mhm.', 'Okay.', 'uh huh', 'I see']) expect(isNodding(sound), sound).toBe(true);
    expect(isNodding('okay, but not the red one')).toBe(false);
  });

  it('puts misheard names right', () => {
    const agents = [
      { name: 'Claude', heardAs: ['clod'] },
      { name: 'Claude Code', heardAs: ['cloud code'] },
      { name: 'ChatGPT', heardAs: ['chat gpt'] },
    ] as Agent[];
    expect(fixNames('Hey brama, ask clod and cloud code, not chat GPT.', agents)).toBe('Hey Brahma, ask Claude and Claude Code, not ChatGPT.');
    expect(fixNames('clodhopper', agents)).toBe('clodhopper');
  });

  it('understands a spoken yes and no', () => {
    const approval = { options: [{ id: 'a', tone: 'allow' }, { id: 'b', tone: 'always' }, { id: 'c', tone: 'deny' }] } as Approval;
    expect(optionFor('Yeah, go ahead.', approval)).toBe('a');
    expect(optionFor('Yes, always allow that', approval)).toBe('b');
    expect(optionFor('No, don’t do it', approval)).toBe('c');
    expect(optionFor('What does it want to write?', approval)).toBeUndefined();
  });
});

describe('hearing', () => {
  it('keeps the first round when the recognizer goes round in circles', () => {
    const round = 'Find the best standing desk for the studio and write ';
    expect(unwound(`${round}${round}${round}the best`)).toBe(round.trim());
    expect(unwound('Find the best standing desk for the studio and write me a one-page brief.')).toBe(
      'Find the best standing desk for the studio and write me a one-page brief.',
    );
    expect(unwound('No, no, no. Not that one.')).toBe('No, no, no. Not that one.');
  });

  it('waits when a sentence trails off', () => {
    for (const open of ['Compare the red one and', 'I think we should, um', 'Ask Muse to']) expect(trailsOff(open), open).toBe(true);
    for (const done of ['Yes, go ahead.', 'Compare the red one.', 'Stop']) expect(trailsOff(done), done).toBe(false);
  });
});

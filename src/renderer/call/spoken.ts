import type { Agent, Approval } from '@shared/types';

/* What turns written words into spoken ones, and heard words into what was meant. */

/** Takes out everything that is only there for the eye. */
export function speakable(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/^\s*(#{1,6}|[-*+]|>|\d+[.)])\s+/gm, '')
    .replace(/[*_~`#|]+/g, '')
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/ (?=[,.!?;:])/g, '')
    .trim();
}

const SHORTENED = /\b(e\.g|i\.e|etc|vs|approx|no|mr|mrs|ms|dr|st)\.$/i;
/** A sentence longer than this is read in two parts, so that it starts sooner. */
const LONG = 220;

/** Hands out the sentences of an answer, each one as soon as it is complete. */
export class Reader {
  private at = 0;

  /** Sentences that weren't handed out before. `complete` says that nothing more will be written. */
  next(text: string, complete: boolean): string[] {
    const sentences: string[] = [];
    while (this.at < text.length) {
      const rest = text.slice(this.at);
      const end = endOf(rest, complete);
      if (end === undefined) break;
      this.at += end;
      const words = /^\s*(```|\|)/.test(rest) ? '' : speakable(rest.slice(0, end));
      if (/[\p{L}\p{N}]/u.test(words)) sentences.push(words);
    }
    return sentences;
  }
}

/** Where the first sentence of a text ends, or undefined when that can't be told yet. */
function endOf(text: string, complete: boolean): number | undefined {
  const all = complete ? text.length : undefined;
  if (/^\s*```/.test(text)) {
    const close = text.indexOf('\n```', text.indexOf('```') + 3);
    return close < 0 ? all : close + 4;
  }
  for (const { index, 0: sign } of text.matchAll(/\n+|[.!?…:]["”’')\]*_]*(?=\s)/g)) {
    const end = index + sign.length;
    if (sign.startsWith('.') && SHORTENED.test(text.slice(0, index + 1))) continue;
    if (sign.startsWith(':') && !/^\s*\n/.test(text.slice(end))) continue;
    if (/^\s*(\d+\.|[-*+])$/.test(text.slice(0, end))) continue;
    return end;
  }
  const pause = text.length > LONG ? text.slice(0, LONG).search(/[,;–—]\s[^,;–—]*$/) : -1;
  return pause > 40 ? pause + 1 : all;
}

const wordsOf = (text: string): string[] => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean);

/** True when what was heard is mostly Brahma's own voice coming back from the loudspeaker. */
export function isEcho(heard: string, saying: string): boolean {
  const words = wordsOf(heard);
  const own = wordsOf(saying);
  if (words.length === 0) return true;
  if (words.length < 3) return ` ${own.join(' ')} `.includes(` ${words.join(' ')} `);
  let from = 0;
  let found = 0;
  for (const word of words) {
    const place = own.indexOf(word, from);
    if (place < 0) continue;
    from = place + 1;
    found++;
  }
  return found / words.length >= 0.7;
}

const NODDING = /^(uh[ -]?huh|m+[ -]?h*m+|hm+|yeah|yep|ok(ay)?|right|i see|got it|sure|nice|good|great)[\s.,!]*$/i;

/** True for the small sounds people make to show that they are listening. */
export const isNodding = (text: string): boolean => NODDING.test(text.trim());

const BRAHMA_HEARD_AS = ['brama', 'bramha', 'brahman', 'broma', 'bromma', 'bhrama'];

/** Speech recognition doesn't know the agents' names, so their usual mishearings are put right. */
export function fixNames(text: string, agents: Agent[]): string {
  const pairs = [
    ...BRAHMA_HEARD_AS.map((heard) => [heard, 'Brahma'] as const),
    ...agents.flatMap(({ name, heardAs = [] }) => [name, ...heardAs].map((heard) => [heard, name] as const)),
  ].sort(([a], [b]) => b.length - a.length);
  const names = new Map(pairs.map(([heard, name]) => [heard.toLowerCase(), name]));
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${[...names.keys()].join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  return text.replace(pattern, (heard) => names.get(heard.toLowerCase())!);
}

const YES = /\b(yes|yeah|yep|sure|ok(ay)?|go ahead|allow( it)?|do it|fine|please do|haan|theek hai)\b/i;
const NO = /\b(no|nope|don.?t|do not|stop|never|deny|leave it|not now|nahi+n?)\b/i;

/** What a spoken answer means for an approval: the option it picks, or nothing when it was about something else. */
export function optionFor(text: string, { options }: Approval): string | undefined {
  if (wordsOf(text).length > 8) return undefined;
  const pick = (tone: string) => options.find((option) => option.tone === tone)?.id;
  if (NO.test(text)) return pick('deny');
  if (/\balways\b/i.test(text)) return pick('always') ?? pick('allow');
  return YES.test(text) ? pick('allow') : undefined;
}

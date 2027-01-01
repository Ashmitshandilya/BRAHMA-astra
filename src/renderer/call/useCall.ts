import { create } from 'zustand';
import { type AgentQuestion, type Approval, HEAD, type Message, type Problem } from '@shared/types';
import type { FromVoice } from '@shared/voice';
import { scene } from '../Backdrop';
import { brahma, Failure } from '../bridge';
import { attempt, go, open, useBrahma } from '../state';
import { Line } from './line';
import { Mic, Speaker } from './sound';
import { fixNames, isEcho, isNodding, optionFor, Reader } from './spoken';

export type Phase = 'connecting' | 'listening' | 'hearing' | 'thinking' | 'speaking';

interface CallState {
  phase: Phase;
  since: number;
  muted: boolean;
  /** What the owner is saying, or has just said. */
  mine: string;
  /** The sentence Brahma is saying now, and how long it takes to say it. */
  line?: { id: number; text: string; seconds: number };
  problem?: Problem;
}

const fresh = (): CallState => ({ phase: 'connecting', since: Date.now(), muted: false, mine: '', line: undefined, problem: undefined });

export const useCall = create<CallState>()(fresh);

/** How loud each side is right now. Read by whatever moves with the voices. */
export const levels = { mine: 0, brahma: 0 };

const GOODBYE = /^(ok(ay)?[,.]? |thanks?[,.]? |thank you[,.]? )?(good ?bye|bye( bye)?|hang up|end (the |this )?call|that.?s all)( for now)?[,.]?( brahma)?[\s.!]*$/i;

/** One call with Brahma's Head, from picking up to hanging up. */
export class Call {
  private line?: Line;
  private mic?: Mic;
  private speaker = new Speaker();
  private since = Date.now();
  private ids = 0;
  /** Sentences that are being made or spoken, oldest first. */
  private saying = new Map<number, string>();
  /** The last sentences that were spoken, to recognise them when they come back through the microphone. */
  private said: string[] = [];
  /** One reader per answer. Null once the rest of it stays unsaid. */
  private readers = new Map<string, Reader | null>();
  private hearing = false;
  /** The owner began to speak while Brahma was still talking. */
  private over = false;
  private waiting = false;
  private asking?: { approval: Approval; answers: Record<string, string> };
  private asked = new Set<string>();
  private leaving = false;
  private ended = false;
  private beat = 0;
  private unfollow?: () => void;

  constructor(private threadId: string | undefined) {
    useCall.setState(fresh());
    void this.connect();
  }

  mute(muted: boolean): void {
    if (this.mic) this.mic.muted = muted;
    useCall.setState({ muted });
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    cancelAnimationFrame(this.beat);
    Object.assign(levels, { mine: 0, brahma: 0 });
    this.unfollow?.();
    this.line?.close();
    this.mic?.close();
    this.speaker.close();
  }

  private async connect(): Promise<void> {
    try {
      this.line = await Line.open((message) => this.receive(message));
      if (this.ended) return this.line.close();
      this.mic = await Mic.open((samples) => this.line?.send({ type: 'sound', samples }));
      if (this.ended) return this.mic.close();
      // Its owner may have pressed Mute while the call was still connecting.
      this.mic.muted = useCall.getState().muted;
    } catch (error) {
      return this.fail(error);
    }
    this.unfollow = useBrahma.subscribe(() => this.follow());
    useCall.setState({ since: Date.now() });
    this.pulse();
    this.say(this.hello());
    this.follow();
  }

  private fail(error: unknown): void {
    if (this.ended) return;
    this.end();
    useCall.setState({ problem: problemOf(error) });
  }

  private hello(): string {
    const { missions } = useBrahma.getState();
    const waiting = missions.find(({ threadId, status }) => threadId === this.threadId && status === 'proposed');
    if (waiting) return `I’m here. The plan for ${waiting.title} is still waiting for your go-ahead.`;
    return this.threadId ? 'I’m here. Go on.' : `${hail()}. What can I take off your hands?`;
  }

  /* ---------- Listening ---------- */

  private receive(message: FromVoice): void {
    switch (message.type) {
      case 'broken':
        return this.fail(new Error(message.detail));
      case 'speech':
        return this.speak(message);
      case 'hearing':
        this.hearing = true;
        this.over = this.saying.size > 0;
        if (this.over) this.speaker.duck(true);
        return this.settle();
      case 'caption': {
        if (this.isNothing(message.text)) return;
        this.fallSilent();
        useCall.setState({ mine: this.names(message.text) });
        return this.settle();
      }
      case 'heard': {
        this.hearing = false;
        this.speaker.duck(false);
        if (!this.isNothing(message.text)) {
          this.fallSilent();
          void this.take(this.names(message.text));
        }
        this.settle();
      }
    }
  }

  /** A noise, Brahma's own voice, or a nod while there is more to say. */
  private isNothing(text: string): boolean {
    if (!text.trim()) return true;
    return this.over && (isEcho(text, this.said.join(' ')) || (isNodding(text) && this.saying.size > 1));
  }

  private names = (text: string) => fixNames(text, useBrahma.getState().agents);

  /** The owner has finished a turn. */
  private async take(text: string): Promise<void> {
    useCall.setState({ mine: text });
    if (GOODBYE.test(text.trim())) {
      this.leaving = true;
      return this.say('Talk soon.');
    }
    if (this.asking && this.answer(text)) return;
    this.waiting = true;
    this.settle();
    const sent = await attempt(brahma.send({ channel: HEAD, threadId: this.threadId, text, spoken: true }));
    if (this.ended) return;
    if (!sent) {
      this.waiting = false;
      return this.say('Something went wrong. Please say that again.');
    }
    if (this.threadId === sent.threadId) return;
    this.threadId = sent.threadId;
    if (useBrahma.getState().calling === 'open') go({ page: 'hub', threadId: sent.threadId });
    else void open(sent.threadId);
  }

  /* ---------- Speaking ---------- */

  private say(text: string): void {
    const { voice, voiceSpeed: speed } = useBrahma.getState().settings;
    const id = ++this.ids;
    this.saying.set(id, text);
    this.line?.send({ type: 'say', id, text, voice, speed });
    this.settle();
  }

  private speak({ id, samples, rate }: Extract<FromVoice, { type: 'speech' }>): void {
    const text = this.saying.get(id);
    if (text === undefined || this.ended) return;
    const started = (seconds: number) => {
      this.said = [...this.said.slice(-2), text];
      useCall.setState({ line: { id, text, seconds }, mine: '' });
    };
    const ended = () => {
      this.saying.delete(id);
      if (this.leaving && this.saying.size === 0) useBrahma.setState({ calling: undefined });
      else this.settle();
    };
    this.speaker.play(samples as Float32Array<ArrayBuffer>, rate, started, ended);
  }

  /** Stops in the middle of a word. What was still to be said stays unsaid. */
  private fallSilent(): void {
    for (const id of this.readers.keys()) this.readers.set(id, null);
    if (this.saying.size === 0) return;
    this.saying.clear();
    this.line?.send({ type: 'hush' });
    this.speaker.hush();
  }

  /** Reads aloud whatever Brahma writes in this conversation, and puts waiting questions into words. */
  private follow(): void {
    const { messages, approvals } = useBrahma.getState();
    for (const message of messages[this.threadId ?? ''] ?? []) {
      if (message.author === 'brahma' && message.at >= this.since) this.read(message);
    }
    if (this.asking && !approvals.some(({ id }) => id === this.asking!.approval.id)) this.asking = undefined;
    const next = this.asking ? undefined : approvals.find(({ id }) => !this.asked.has(id));
    if (!next) return;
    this.asked.add(next.id);
    this.asking = { approval: next, answers: {} };
    this.say(next.questions ? `${this.nameOf(next)} asks: ${aloud(next.questions[0]!)}` : `${next.title}. Is that okay?`);
  }

  private nameOf = ({ agentId }: Approval) => useBrahma.getState().agents.find(({ id }) => id === agentId)?.name ?? 'An agent';

  private read(message: Message): void {
    const known = this.readers.get(message.id);
    if (known === null) return;
    const reader = known ?? new Reader();
    const complete = message.state !== 'streaming';
    this.readers.set(message.id, complete ? null : reader);
    const sentences = reader.next(message.text, complete);
    if (complete && message.problem) sentences.push(`${message.problem.title}. ${message.problem.fix}`);
    if (sentences.length || complete) this.waiting = false;
    for (const sentence of sentences) this.say(sentence);
    if (complete && sentences.length === 0) this.settle();
  }

  /** Takes what was said as the answer to an agent's question. False when it was about something else. */
  private answer(text: string): boolean {
    const { approval, answers } = this.asking!;
    const { id, questions } = approval;
    if (!questions) {
      const optionId = optionFor(text, approval);
      if (!optionId) return false;
      this.asking = undefined;
      void attempt(brahma.answerApproval(id, { optionId }));
      const allowed = approval.options.find((option) => option.id === optionId)!.tone !== 'deny';
      this.say(allowed ? 'Okay, it goes ahead.' : 'Okay, it won’t.');
      return true;
    }
    const open = questions.find(({ question }) => !(question in answers))!;
    const picked = open.options.map(({ label }) => label).filter((label) => text.toLowerCase().includes(label.toLowerCase()));
    answers[open.question] = (open.multiple ? picked.join(', ') : picked[0]) || text;
    const next = questions.find(({ question }) => !(question in answers));
    if (next) this.say(aloud(next));
    else {
      this.asking = undefined;
      void attempt(brahma.answerApproval(id, { answers }));
      this.say('I’ll pass that on.');
    }
    return true;
  }

  /* ---------- Showing it ---------- */

  private settle(): void {
    const speaking = this.saying.size > 0;
    const phase: Phase = this.hearing && !(this.over && speaking) ? 'hearing' : speaking ? 'speaking' : this.waiting ? 'thinking' : 'listening';
    if (useCall.getState().phase !== phase) useCall.setState({ phase });
  }

  private pulse = (): void => {
    this.beat = requestAnimationFrame(this.pulse);
    levels.brahma += (this.speaker.level - levels.brahma) * 0.35;
    levels.mine += ((this.mic?.level ?? 0) - levels.mine) * 0.35;
    scene.stage?.sound(levels.brahma);
  };
}

const hail = (): string => `Hello ${useBrahma.getState().settings.ownerName}`.trim();

/** A question with its answers, the way people ask it. */
function aloud({ question, options }: AgentQuestion): string {
  return [question, new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(options.map(({ label }) => label))].filter(Boolean).join(' ');
}

function problemOf(error: unknown): Problem {
  if (error instanceof Failure) return error.problem;
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') {
    return {
      title: 'Brahma can’t use the microphone',
      fix: 'In Windows, open Settings, then Privacy & security, then Microphone. Switch on microphone access, and access for desktop apps.',
    };
  }
  if (name === 'NotFoundError') return { title: 'No microphone found', fix: 'Plug one in or switch your headset on, then call again.' };
  if (name === 'NotReadableError') return { title: 'The microphone is busy', fix: 'Another program is holding on to it. Close that program, then call again.' };
  return {
    title: 'The voice stopped working',
    fix: 'Call again. If that doesn’t help, remove the voice in Settings and download it afresh.',
    reason: error instanceof Error ? error.message : String(error),
  };
}

/** Lets the owner hear a voice before choosing it. Done once it has finished speaking. */
export async function hear(voice: number, speed: number): Promise<void> {
  const speaker = new Speaker();
  let line: Line | undefined;
  try {
    await new Promise<void>((done, failed) => {
      const listen = (message: FromVoice) => {
        if (message.type === 'speech') speaker.play(message.samples as Float32Array<ArrayBuffer>, message.rate, () => undefined, done);
        else if (message.type === 'broken') failed(new Error(message.detail));
      };
      Line.open(listen).then((open) => {
        line = open;
        line.send({ type: 'say', id: 1, text: `${hail()}. Muse has reported, and it is good news.`, voice, speed });
      }, failed);
    });
  } finally {
    line?.close();
    speaker.close();
  }
}

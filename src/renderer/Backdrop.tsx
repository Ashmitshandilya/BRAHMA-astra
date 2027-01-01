import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import type { Agent } from '@shared/types';
import { BAR, columnFor, isRoomy, SIDE, useHeight, useWidth } from './layout';
import { type Frame, type Mood, roomFor, Stage, type Star, type View } from './scene/stage';
import { go, lights, type Place, stepOf, threadOf, useBrahma, visit } from './state';
import { type Glow, Medallion } from './ui/Medallion';
import { condition } from './words';

/** The living picture, for parts of the window that make waves in it. Missing when this PC can't draw it. */
export const scene: { stage?: Stage } = {};

interface Shot {
  view: View;
  frame: Frame;
  focus?: string;
  /** How much the picture steps back so that words can be read on top of it. */
  dark: number;
  /** Whose marks are shown on their stars. */
  marks: 'all' | 'one' | 'none';
}

function shotFor(place: Place, over: 'intro' | 'call' | undefined, width: number, height: number): Shot {
  const free = width - SIDE;
  const talking = threadOf(place) !== undefined;
  if (over === 'intro') return { view: 'call', frame: { x: 0, y: 0, width, height: height * 0.6 }, dark: 0, marks: 'none' };
  if (over === 'call') return { view: 'call', frame: { x: 0, y: BAR, width, height: height - 330 }, dark: 0, marks: 'all' };
  if (place.page === 'hub') {
    if (talking && isRoomy(width)) {
      return { view: 'hub', frame: { x: SIDE, y: BAR, width: free - columnFor(width), height: height - BAR - 24 }, dark: 0, marks: 'all' };
    }
    return { view: 'hub', frame: { x: SIDE, y: 54, width: free, height: height - 354 }, dark: talking ? 0.68 : 0, marks: talking ? 'none' : 'all' };
  }
  if (place.page === 'agent') {
    const frame = { x: SIDE, y: 0, width: free, height: talking ? 120 : height * 0.56 };
    return { view: 'agent', frame, focus: place.id, dark: talking ? 0.5 : 0.1, marks: talking ? 'none' : 'one' };
  }
  return { view: 'sky', frame: { x: SIDE, y: 0, width: free, height }, dark: 0.55, marks: 'none' };
}

const REST: Mood = { open: 0.92, glow: 1, lift: 0.35 };
const THINKING: Mood = { open: 1, glow: 1.28, lift: 0.75 };
const WORKING: Mood = { open: 1, glow: 1.12, lift: 0.8 };
const BUD: Mood = { open: 0, glow: 0.45, lift: 0 };

/** True while Brahma is writing in the conversation that is open. */
const useThinking = (): boolean =>
  useBrahma((state) => {
    const list = state.messages[threadOf(state.place) ?? ''];
    return state.place.page === 'hub' && list?.at(-1)?.author === 'brahma' && list.at(-1)!.state === 'streaming';
  });

export function Backdrop({ intro }: { intro?: 'bud' | 'open' }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [stage, setStage] = useState<Stage>();
  const width = useWidth();
  const height = useHeight();
  const place = useBrahma((state) => state.place);
  const calling = useBrahma((state) => state.calling);
  const agents = useBrahma((state) => state.agents);
  const missions = useBrahma((state) => state.missions);
  const calm = useBrahma((state) => state.settings.motion === 'calm');
  const thinking = useThinking();

  useEffect(() => {
    let made: Stage;
    try {
      made = new Stage(canvas.current!);
    } catch {
      document.body.dataset.flat = ''; // No graphics here. A still of the scene takes its place.
      return;
    }
    scene.stage = made;
    setStage(made);
    const shine = (id: string, way: 'out' | 'back') => made.send(id, way);
    lights.add(shine);
    const point = (event: PointerEvent) =>
      made.point(event.clientX, event.clientY, (event.target as HTMLElement).closest('[data-water]') !== null);
    window.addEventListener('pointermove', point);
    return () => {
      lights.delete(shine);
      window.removeEventListener('pointermove', point);
      scene.stage = undefined;
      made.dispose();
    };
  }, []);

  useEffect(() => stage?.resize(width, height), [stage, width, height]);

  useEffect(() => {
    if (!stage) return;
    const settle = () => (stage.calmly = calm || !document.hasFocus());
    settle();
    window.addEventListener('focus', settle);
    window.addEventListener('blur', settle);
    return () => {
      window.removeEventListener('focus', settle);
      window.removeEventListener('blur', settle);
    };
  }, [stage, calm]);

  const stars = useMemo<Star[]>(
    () =>
      agents.map(({ id, hue, health }) => ({
        id,
        hue,
        light: stepOf(id, missions) ? 'working' : health.state === 'ready' ? 'ready' : 'dim',
      })),
    [agents, missions],
  );
  useEffect(() => stage?.show(stars), [stage, stars]);

  const shot = shotFor(place, intro ? 'intro' : calling === 'open' ? 'call' : undefined, width, height);
  const { view, focus, dark, marks } = shot;
  const { x, y, width: w, height: h } = shot.frame;
  // With many stars there is less room for each. First they say less, then their marks get smaller.
  const room = view === 'agent' ? Infinity : roomFor(view, shot.frame, agents.length);
  const words = room > 120 ? 'all' : room > 100 ? 'names' : 'none';
  useEffect(() => stage?.look(view, { x, y, width: w, height: h }, focus), [stage, view, focus, x, y, w, h]);
  useEffect(() => stage?.darken(dark), [stage, dark]);

  const busy = missions.some(({ status }) => status === 'working' || status === 'reading');
  const mood = intro === 'bud' ? BUD : thinking ? THINKING : busy ? WORKING : REST;
  useEffect(() => stage?.feelLike(mood), [stage, mood]);
  useEffect(() => stage?.start(), [stage]); // Last, when it knows all of the above.

  return (
    <div className="backdrop" style={{ '--dark': dark } as CSSProperties}>
      <canvas ref={canvas} data-water />
      <div className="stars" data-seen={marks} data-words={words} style={{ '--fit': Math.min(1, room / 78) } as CSSProperties}>
        {stage && agents.map((agent) => <Star key={agent.id} agent={agent} stage={stage} focused={focus === agent.id} />)}
      </div>
    </div>
  );
}

/** What an agent's star says: how it is, or what it is doing this second. */
function useStar(agent: Agent): { glow: Glow; line: string; threadId?: string } {
  const missions = useBrahma((state) => state.missions);
  const doing = useBrahma((state) => state.doing);
  const named = useBrahma((state) => state.named.includes(agent.id));
  const asking = useBrahma((state) => state.approvals.find(({ agentId }) => agentId === agent.id));
  const work = stepOf(agent.id, missions);
  if (asking) return { glow: 'needs-you', line: 'Needs your okay', threadId: asking.threadId };
  if (work) {
    const { step } = work;
    if (step.status === 'needs-you') return { glow: 'needs-you', line: 'Waiting for you', threadId: step.threadId };
    return { glow: 'working', line: doing[step.threadId ?? ''] ?? step.title, threadId: step.threadId };
  }
  const ready = agent.health.state === 'ready';
  return { glow: named ? 'named' : ready ? 'ready' : 'off', line: condition(agent) };
}

function Star({ agent, stage, focused }: { agent: Agent; stage: Stage; focused: boolean }) {
  const { glow, line, threadId } = useStar(agent);
  return (
    <button
      type="button"
      className="star"
      data-focused={focused}
      data-quiet={glow === 'ready' || glow === 'off'}
      ref={(element) => stage.hold(agent.id, element)}
      onClick={() => (threadId ? go({ page: 'agent', id: agent.id, threadId }) : visit(agent.id))}
    >
      <Medallion agent={agent} size={52} glow={glow} />
      <span className="star-words" data-glow={glow}>
        <b>{agent.name}</b>
        <span key={line}>{line}</span>
      </span>
    </button>
  );
}

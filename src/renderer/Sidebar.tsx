import { BookOpen, KeyRound, Plus, Settings2 } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { type Agent, HEAD } from '@shared/types';
import { go, lights, type Place, stepOf, useBrahma, visit } from './state';
import { Logo } from './ui/Logo';
import { type Glow, Medallion } from './ui/Medallion';
import { condition, count } from './words';

const ROW = 54;

/** Light on its way along the stem, between the flower at the top and one agent. */
interface Spark {
  key: number;
  row: number;
  way: 'out' | 'back';
  hue: string;
}

/** Brahma's Head is the flower. Every agent is a bud on its stem. */
export function Sidebar() {
  const agents = useBrahma((state) => state.agents);
  const place = useBrahma((state) => state.place);
  const [sparks, setSparks] = useState<Spark[]>([]);

  useEffect(() => {
    let key = 0;
    const shine = (id: string, way: 'out' | 'back') => {
      const row = agents.findIndex((agent) => agent.id === id);
      if (row >= 0) setSparks((now) => [...now, { key: ++key, row, way, hue: agents[row]!.hue }]);
    };
    lights.add(shine);
    return () => void lights.delete(shine);
  }, [agents]);

  return (
    <nav className="side" aria-label="Channels">
      <div className="wordmark drag">
        Brahma <span lang="hi">ब्रह्मा</span>
      </div>
      <HeadRow here={place.page === 'hub'} />
      <div className="stem" style={{ '--row': `${ROW}px` } as CSSProperties}>
        <Stem rows={agents.length + 1} />
        {sparks.map((spark) => (
          <i
            key={spark.key}
            className="spark"
            data-way={spark.way}
            style={{ '--hue': spark.hue, '--to': `${spark.row * ROW + ROW / 2}px` } as CSSProperties}
            onAnimationEnd={() => setSparks((now) => now.filter(({ key }) => key !== spark.key))}
          />
        ))}
        {agents.map((agent) => (
          <Channel key={agent.id} agent={agent} here={place.page === 'agent' && place.id === agent.id} />
        ))}
        <button type="button" className="channel add" aria-current={place.page === 'add' && !place.keys} onClick={() => go({ page: 'add' })}>
          <span className="bud">
            <Plus size={16} />
          </span>
          <span className="channel-words">Add an AI</span>
        </button>
      </div>
      <div className="side-foot">
        <Corner place={{ page: 'add', keys: true }} here={place.page === 'add' && place.keys} icon={<KeyRound size={17} />} label="API keys" />
        <Corner place={{ page: 'library' }} here={place.page === 'library'} icon={<BookOpen size={17} />} label="Skills and memory" />
        <Corner place={{ page: 'settings' }} here={place.page === 'settings'} icon={<Settings2 size={17} />} label="Settings" />
      </div>
    </nav>
  );
}

function Corner({ place, here, icon, label }: { place: Place; here?: boolean; icon: React.ReactNode; label: string }) {
  return (
    <button type="button" className="corner" aria-current={here} onClick={() => go(place)}>
      {icon}
      {label}
    </button>
  );
}

function HeadRow({ here }: { here: boolean }) {
  const line = useBrahma((state) => {
    const running = state.missions.filter(({ status }) => status === 'working' || status === 'reading').length;
    if (state.approvals.length) return 'Needs your okay';
    if (running) return `${count(running, 'task')} running`;
    if (state.brain.demo) return 'Demo mode';
    return state.brain.ready ? 'Ready' : 'Can’t think right now';
  });
  const unread = useBrahma((state) => state.unread.includes(HEAD));
  return (
    <button type="button" className="head-row" aria-current={here} onClick={() => go({ page: 'hub' })}>
      <Logo size={38} />
      <span className="channel-words">
        <b>Brahma’s Head</b>
        <small>{line}</small>
      </span>
      {unread && <span className="unread" aria-label="Something new" />}
    </button>
  );
}

function Channel({ agent, here }: { agent: Agent; here: boolean }) {
  const missions = useBrahma((state) => state.missions);
  const work = stepOf(agent.id, missions);
  const asking = useBrahma((state) => state.approvals.some(({ agentId }) => agentId === agent.id));
  const named = useBrahma((state) => state.named.includes(agent.id));
  const unread = useBrahma((state) => state.unread.includes(agent.id));
  const waits = asking || work?.step.status === 'needs-you';
  const glow: Glow = waits ? 'needs-you' : work ? 'working' : named ? 'named' : agent.health.state === 'ready' ? 'ready' : 'off';
  const line = waits ? 'Needs you' : (work?.step.title ?? condition(agent));
  return (
    <button
      type="button"
      className="channel"
      data-glow={glow}
      aria-current={here}
      style={{ '--hue': agent.hue } as CSSProperties}
      onClick={() => visit(agent.id)}
    >
      <Medallion agent={agent} size={34} glow={glow} />
      <span className="channel-words">
        <b>{agent.name}</b>
        <small>{line}</small>
      </span>
      {unread && <span className="unread" aria-label="Something new" />}
    </button>
  );
}

/** The stem that joins them, swaying a little to either side between two buds. */
function Stem({ rows }: { rows: number }) {
  const height = rows * ROW;
  const bends = Array.from({ length: rows }, (_, i) => {
    const side = i % 2 ? -5 : 5;
    return `c${side} ${ROW * 0.3} ${side} ${ROW * 0.7} 0 ${ROW}`;
  });
  const leaf = 'c5 -1 9 -5 10 -11 c-6 0 -10 4 -10 11z';
  return (
    <svg className="stem-line" width="40" height={height} viewBox={`0 0 40 ${height}`} aria-hidden>
      <path d={`M20 ${-ROW / 2} ${bends.join(' ')}`} />
      {rows > 3 && <path className="leaf" d={`M22.5 ${ROW * 2 + 3} ${leaf}`} />}
    </svg>
  );
}

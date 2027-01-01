import type { CSSProperties, ReactNode } from 'react';
import type { AgentDef } from '@shared/types';

const solid = { fill: 'currentColor', stroke: 'none' };
const tinted = { fill: 'currentColor', fillOpacity: 0.2 };

/** One drawing per agent, made for Brahma. None of them is a company's logo. */
const MARKS: Record<string, ReactNode> = {
  // A keystone arch: the builder.
  arch: (
    <>
      <path {...tinted} d="M3.8 20.2V12a8.2 8.2 0 0 1 16.4 0v8.2h-4.7V12a3.5 3.5 0 0 0-7 0v8.2z" />
      <path d="M8.2 9.9 4.9 7.7M15.8 9.9l3.3-2.2" />
      <path {...solid} d="M9.9 2.6h4.2a.5.5 0 0 1 .5.6l-1.1 5.9a.6.6 0 0 1-.6.5h-1.8a.6.6 0 0 1-.6-.5L9.4 3.2a.5.5 0 0 1 .5-.6z" />
    </>
  ),
  // Two paisleys, each in the curve of the other.
  duet: (
    <>
      <path {...tinted} d="M10.9 3.1C6.1 4.5 3.1 8.1 3.1 12.3c0 3.6 2.3 6 5.1 6 2.5 0 4.2-1.8 4.2-4 0-3.9-4-5.5-1.5-11.2z" />
      <path {...tinted} d="M13.1 20.9c4.8-1.4 7.8-5 7.8-9.2 0-3.6-2.3-6-5.1-6-2.5 0-4.2 1.8-4.2 4 0 3.9 4 5.5 1.5 11.2z" />
      <circle {...solid} cx="8" cy="14.2" r="1.25" />
      <circle {...solid} cx="16" cy="9.8" r="1.25" />
    </>
  ),
  // A command line whose cursor is a petal.
  prompt: (
    <>
      <path d="m4.4 6.6 5.6 5.4-5.6 5.4" strokeWidth={2} />
      <path {...tinted} d="M16.6 5.2c2.3 2.5 3.1 4.6 3.1 6.8s-.8 4.3-3.1 6.8c-2.3-2.5-3.1-4.6-3.1-6.8s.8-4.3 3.1-6.8z" />
      <path d="M16.6 10v4" />
    </>
  ),
  // A lens that brings many lines to one point: the analyst.
  lens: (
    <>
      <path {...tinted} d="M10.2 2.9c3.4 5.8 3.4 12.4 0 18.2-3.4-5.8-3.4-12.4 0-18.2z" />
      <path d="M2.2 8h5.6M2.2 16h5.6M12.8 8.3l6 2.8M12.8 15.7l6-2.8M2.2 12h3.9" />
      <circle {...solid} cx="20.5" cy="12" r="1.6" />
    </>
  ),
  ring: (
    <>
      <path d="M18.1 17.9A8.5 8.5 0 1 1 20.4 11" />
      <path d="M8.3 12.4c1.2-2.2 2.5-2.2 3.7 0s2.5 2.2 3.7 0" />
      <circle {...solid} cx="20.3" cy="15" r="1.5" />
    </>
  ),
  coil: (
    <>
      <path
        strokeWidth={1.9}
        d="M12.3 12.9c-.9-.3-1.1-1.5-.3-2.1 1.5-1.1 4 .1 4 2.4 0 2.7-2.3 4.5-4.9 4.5-3.5 0-6.2-2.7-6.2-6.1 0-4.2 3.5-7.4 7.8-7.4 2.3 0 4.2.7 5.7 1.9"
      />
      <path {...solid} d="M17.3 4.5c1.9-.3 4 .9 4.2 2.6.1 1.1-.9 1.6-2 1.3-1.6-.4-3-1.7-3-2.8 0-.6.3-1 .8-1.1z" />
    </>
  ),
  depths: (
    <>
      <path d="M2.8 7.6c3 2.7 6.1 4 9.2 4s6.2-1.3 9.2-4" />
      <path d="M5.8 12.7c2 1.7 4.1 2.6 6.2 2.6s4.2-.9 6.2-2.6" opacity=".75" />
      <path d="M8.9 17.2c1 .9 2.1 1.3 3.1 1.3s2.1-.4 3.1-1.3" opacity=".5" />
      <circle {...solid} cx="12" cy="5.2" r="1.9" />
    </>
  ),
  flint: (
    <>
      <path {...tinted} d="M12.9 2.6 18.8 10l-4.2 11.2-7.8-4.7L5.7 8.2z" />
      <path d="m12.9 2.6-1.3 9.6 3 9M11.6 12.2 18.8 10M11.6 12.2 5.7 8.2M11.6 12.2l-4.8 4.3" />
    </>
  ),
};

export type Glow = 'off' | 'ready' | 'working' | 'needs-you' | 'named';

interface Props {
  agent: Pick<AgentDef, 'name' | 'mark' | 'hue'>;
  size?: number;
  glow?: Glow;
}

/** An agent's sign: its own mark, or the first letter of its name, on a disc of dark glass. */
export function Medallion({ agent, size = 32, glow = 'ready' }: Props) {
  const mark = MARKS[agent.mark];
  return (
    <span className="medallion" data-glow={glow} style={{ '--hue': agent.hue, '--size': `${size}px` } as CSSProperties} aria-hidden>
      {mark ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
          {mark}
        </svg>
      ) : (
        <span className="letter">{(agent.name.trim()[0] ?? '?').toUpperCase()}</span>
      )}
    </span>
  );
}

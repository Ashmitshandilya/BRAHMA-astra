import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { HEAD } from '@shared/types';
import { Composer } from '../Composer';
import { isRoomy, useWidth } from '../layout';
import { draftKey, go, type Place, useBrahma, writeDraft } from '../state';
import { ThreadBar } from '../ThreadBar';
import { greeting, when } from '../words';
import { Approvals } from './Approvals';
import { Conversation } from './Conversation';
import { Reader } from './Reader';

/** How tall the box at the bottom is right now, so that what scrolls behind it can leave room. */
export function useDockHeight() {
  const dock = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const grown = new ResizeObserver(() => setHeight(dock.current!.offsetHeight));
    grown.observe(dock.current!);
    return () => grown.disconnect();
  }, []);
  return [dock, height] as const;
}

export const useBusy = (threadId: string | undefined): boolean =>
  useBrahma((state) => state.messages[threadId ?? '']?.at(-1)?.state === 'streaming');

/** Brahma's Head. At rest it is one box under the flower. In conversation, both stand side by side. */
export function Hub({ place }: { place: Extract<Place, { page: 'hub' }> }) {
  const { threadId } = place;
  const reading = useBrahma((state) => state.reading);
  const roomy = isRoomy(useWidth());
  const [dock, height] = useDockHeight();
  const busy = useBusy(threadId);
  return (
    <section className="hub" data-talking={Boolean(threadId)} data-roomy={roomy} style={{ '--dock': `${height}px` } as React.CSSProperties} aria-label="Brahma’s Head">
      <AnimatePresence>
        {threadId && (
          <motion.div key={threadId} className="talk" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
            <Conversation threadId={threadId} />
          </motion.div>
        )}
      </AnimatePresence>
      <ThreadBar place={place} />
      <div className="dock" ref={dock}>
        {!threadId && <Greeting />}
        <Approvals />
        <Composer place={place} busy={busy} />
        {!threadId && <Openers />}
      </div>
      <AnimatePresence>{reading && <Reader {...reading} />}</AnimatePresence>
    </section>
  );
}

function Greeting() {
  const name = useBrahma((state) => state.settings.ownerName);
  return (
    <h1 className="greeting">
      {greeting()}
      {name && `, ${name}`}
    </h1>
  );
}

const IDEAS = [
  { label: 'Find leads', text: 'Find ten leads for ' },
  { label: 'Compare options', text: 'Compare the best options for ' },
  { label: 'Build something', text: 'Build me ' },
];

/** Unfinished business first. Someone new gets a few ways to begin instead. */
function Openers() {
  const threads = useBrahma((state) => state.threads);
  const recent = threads.filter(({ channel }) => channel === HEAD).slice(0, 3);
  const begin = (text: string) => {
    writeDraft(draftKey({ page: 'hub' }), { text });
    const box = document.querySelector<HTMLTextAreaElement>('.composer textarea');
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(text.length, text.length);
    });
  };
  return (
    <div className="openers">
      {recent.length
        ? recent.map((thread) => (
            <button key={thread.id} type="button" onClick={() => go({ page: 'hub', threadId: thread.id })}>
              <span>{thread.title}</span>
              <small>{when(thread.updatedAt)}</small>
            </button>
          ))
        : IDEAS.map(({ label, text }) => (
            <button key={label} type="button" onClick={() => begin(text)}>
              <span>{label}</span>
            </button>
          ))}
    </div>
  );
}

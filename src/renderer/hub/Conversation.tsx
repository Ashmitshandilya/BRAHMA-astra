import { ArrowDown } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Message } from '@shared/types';
import { useBrahma } from '../state';
import { dayOf } from '../words';
import { Said } from './Said';

const NEAR = 90;

/** Everything said in one conversation. It follows what is new unless its reader has scrolled up. */
export function Conversation({ threadId }: { threadId: string }) {
  const messages = useBrahma((state) => state.messages[threadId]);
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const reached = useRef(0);
  const [behind, setBehind] = useState(false);

  const toEnd = (behavior: ScrollBehavior = 'instant') => box.current?.scrollTo({ top: box.current.scrollHeight, behavior });

  useLayoutEffect(() => {
    following.current = true;
    toEnd();
  }, [threadId, messages !== undefined]);

  // The owner's own words always come into view, and so does a skill, because they just asked for it.
  const last = messages?.at(-1);
  const mine = messages?.findLast(({ author, skillDraft }) => author === 'owner' || skillDraft !== undefined)?.id;
  useLayoutEffect(() => {
    following.current = true;
    toEnd('smooth');
  }, [mine]);

  useEffect(() => {
    const grown = new ResizeObserver(() => following.current && toEnd());
    grown.observe(inner.current!);
    grown.observe(box.current!);
    return () => grown.disconnect();
  }, []);

  // Only moving up means its reader wants to stay there. Text that grows moves the end away too.
  const scrolled = () => {
    const { scrollHeight, scrollTop, clientHeight } = box.current!;
    if (scrollHeight - scrollTop - clientHeight < NEAR) following.current = true;
    else if (scrollTop < reached.current) following.current = false;
    reached.current = scrollTop;
    setBehind(!following.current);
  };

  return (
    <>
      <div className="conversation" ref={box} onScroll={scrolled} tabIndex={-1}>
        <div className="conversation-inner" ref={inner} role="log" aria-live="polite" aria-busy={last?.state === 'streaming'}>
          {messages?.map((message, i) => (
            <Fragment key={message.id}>
              {startsDay(message, messages[i - 1]) && <p className="day">{dayOf(message.at)}</p>}
              <Said message={message} latest={i === messages.length - 1} follows={messages[i - 1]?.author === message.author && !startsDay(message, messages[i - 1])} />
            </Fragment>
          ))}
        </div>
      </div>
      {behind && (
        <button type="button" className="to-latest" onClick={() => toEnd('smooth')}>
          <ArrowDown size={15} /> Latest
        </button>
      )}
    </>
  );
}

const startsDay = (message: Message, before?: Message): boolean => !before || dayOf(before.at) !== dayOf(message.at);

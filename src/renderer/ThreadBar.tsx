import { History, SquarePen, Trash2 } from 'lucide-react';
import { HEAD, type Thread } from '@shared/types';
import { brahma } from './bridge';
import { attempt, channelOf, go, type Place, threadOf, useBrahma, useThread } from './state';
import { Field, IconButton } from './ui/controls';
import { Logo } from './ui/Logo';
import { Menu } from './ui/Menu';
import { ask } from './ui/Question';
import { when } from './words';

/** The name of the conversation that is open, a way to a new one, and the way back to older ones. */
export function ThreadBar({ place }: { place: Extract<Place, { page: 'hub' | 'agent' }> }) {
  const thread = useThread(threadOf(place));
  const fresh = place.page === 'hub' ? 'New task' : 'New conversation';
  return (
    <div className="thread-bar">
      {thread && (
        <>
          <Field className="thread-title" aria-label="Name of this conversation" value={thread.title} maxLength={80} onDone={(title) => void attempt(brahma.renameThread(thread.id, title))} />
          <IconButton label={fresh} tip="below" onClick={() => go({ ...place, threadId: undefined })}>
            <SquarePen size={17} />
          </IconButton>
        </>
      )}
      <Older place={place} />
    </div>
  );
}

function Older({ place }: { place: Extract<Place, { page: 'hub' | 'agent' }> }) {
  const channel = channelOf(place);
  const all = useBrahma((state) => state.threads);
  const threads = all.filter((thread) => thread.channel === channel);
  if (threads.length === 0) return null;
  const remove = async (thread: Thread) => {
    const sure = await ask({ title: 'Delete this conversation?', text: `“${thread.title}” and everything said in it will be gone for good. Files the agents made stay where they are.`, yes: 'Delete' });
    if (sure) await attempt(brahma.deleteThread(thread.id));
  };
  return (
    <Menu label="Earlier conversations" side="below" align="end" tip className="icon-button" face={<History size={17} />}>
      <ul className="older">
        {threads.map((thread) => (
          <li key={thread.id} data-open={thread.id === threadOf(place)}>
            <button type="button" className="menu-item" onClick={() => go({ ...place, threadId: thread.id })}>
              <span className="menu-words">
                <span>{thread.title}</span>
                <small>
                  {channel !== HEAD && thread.missionId && <Logo size={13} />}
                  {when(thread.updatedAt)}
                </small>
              </span>
            </button>
            <button type="button" className="icon-button" aria-label={`Delete ${thread.title}`} onClick={() => void remove(thread)}>
              <Trash2 size={15} />
            </button>
          </li>
        ))}
      </ul>
    </Menu>
  );
}

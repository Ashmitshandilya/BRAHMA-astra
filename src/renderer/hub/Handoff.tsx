import { ArrowUpRight, Check } from 'lucide-react';
import { useState } from 'react';
import { brahma } from '../bridge';
import { attempt, useAgent, useThread } from '../state';
import { Button } from '../ui/controls';

/** Work for an agent that no program can reach: its owner carries the words over and brings the answer back. */
export function Handoff({ threadId, text, url }: { threadId: string; text: string; url: string }) {
  const agent = useAgent(useThread(threadId)?.channel);
  const [taken, setTaken] = useState(false);
  const [answer, setAnswer] = useState('');
  const name = agent?.name ?? 'the agent';
  const take = () => {
    void brahma.copy(text);
    void brahma.openLink(url);
    setTaken(true);
  };
  return (
    <div className="handoff">
      <ol>
        <li data-done={taken}>
          <span>{taken ? 'Copied. Paste it there and wait for the answer.' : `Copy this and open ${name}.`}</span>
          <Button look={taken ? 'soft' : 'main'} icon={taken ? <Check size={16} /> : <ArrowUpRight size={16} />} onClick={take}>
            {taken ? 'Copy again' : `Copy and open ${name}`}
          </Button>
        </li>
        <li>
          <label htmlFor={`back-${threadId}`}>Paste {name}’s answer here.</label>
          <textarea id={`back-${threadId}`} className="field" rows={4} value={answer} onChange={(event) => setAnswer(event.target.value)} />
          <Button look={taken ? 'main' : 'soft'} disabled={!answer.trim()} onClick={() => void attempt(brahma.pasteReply(threadId, answer.trim()))}>
            Bring it back
          </Button>
        </li>
      </ol>
    </div>
  );
}

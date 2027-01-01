import { KeyRound, Pencil, Trash2, X } from 'lucide-react';
import type { Agent, AgentDef, ConnectionOption } from '@shared/types';
import { brahma } from '../bridge';
import { attempt } from '../state';
import { IconButton } from '../ui/controls';
import { ask } from '../ui/Question';

/** An agent, or an entry of the catalog that isn't in the list yet. */
export type Candidate = AgentDef & Partial<Agent>;

/** The way an agent connects with a key, if it has one. */
export const keyWay = ({ options }: AgentDef): ConnectionOption | undefined => options.find(({ keyUrl }) => keyUrl !== undefined);

interface Props {
  agent: Candidate;
  /** What is being typed. Undefined as long as a saved key stays the way it is. */
  typed: string | undefined;
  onType: (typed: string | undefined) => void;
  onEnter: () => void;
}

/** Where a key goes in. Once it is saved, only its end is shown. */
export function KeyField({ agent: { id, name, keyEnd }, typed, onType, onEnter }: Props) {
  const saved = keyEnd !== undefined;
  const remove = async () => {
    const sure = await ask({ title: `Delete ${name}’s key?`, text: 'It is deleted from this PC. It stays valid until you also delete it on the provider’s page.', yes: 'Delete' });
    if (sure) await attempt(brahma.forgetKey(id));
  };
  if (saved && typed === undefined) {
    return (
      <div className="key">
        <KeyRound size={16} />
        <span className="key-end" role="img" aria-label={keyEnd ? `Saved key that ends in ${keyEnd}` : 'Saved key'}>
          •••• {keyEnd}
        </span>
        <IconButton label="Replace the key" onClick={() => onType('')}>
          <Pencil size={16} />
        </IconButton>
        <IconButton label="Delete the key" onClick={() => void remove()}>
          <Trash2 size={16} />
        </IconButton>
      </div>
    );
  }
  return (
    <div className="key">
      <input
        className="field"
        type="password"
        aria-label={`API key for ${name}`}
        placeholder={saved ? 'Paste the new key' : 'Paste the key'}
        autoComplete="off"
        autoFocus={saved}
        value={typed ?? ''}
        onChange={(event) => onType(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && onEnter()}
      />
      {saved && (
        <IconButton label="Keep the saved key" onClick={() => onType(undefined)}>
          <X size={17} />
        </IconButton>
      )}
    </div>
  );
}

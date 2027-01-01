import { Check } from 'lucide-react';
import { useState } from 'react';
import { brahma } from '../bridge';
import { attempt, go } from '../state';
import { Button } from '../ui/controls';
import { titled } from '../words';

/** A skill Brahma wrote down from finished work. It counts only once its owner has read and saved it. */
export function SkillDraft({ text }: { text: string }) {
  const [draft, setDraft] = useState(text);
  const [saved, setSaved] = useState('');
  const save = async () => {
    const skill = await attempt(brahma.saveSkill(draft));
    if (skill) setSaved(skill.name);
  };
  return (
    <div className="skill-draft">
      <textarea className="field code-field" aria-label="The skill" rows={Math.min(18, draft.split('\n').length + 1)} value={draft} onChange={(event) => setDraft(event.target.value)} />
      <div className="row">
        {saved ? (
          <>
            <span className="good">
              <Check size={16} /> Saved as “{titled(saved)}”
            </span>
            <Button look="plain" onClick={() => go({ page: 'library' })}>
              See all skills
            </Button>
          </>
        ) : (
          <Button look="main" onClick={() => void save()}>
            Save this skill
          </Button>
        )}
      </div>
    </div>
  );
}

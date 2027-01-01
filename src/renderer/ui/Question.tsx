import { create } from 'zustand';
import { Button } from './controls';
import { Sheet } from './Sheet';

interface Asked {
  title: string;
  text: string;
  /** What the button that goes ahead says. */
  yes: string;
  answer: (yes: boolean) => void;
}

const useAsked = create<{ asked?: Asked }>()(() => ({}));

/** Asks before something that can't be undone. */
export const ask = (question: Omit<Asked, 'answer'>): Promise<boolean> =>
  new Promise((answer) => useAsked.setState({ asked: { ...question, answer } }));

export function Question() {
  const asked = useAsked((state) => state.asked);
  if (!asked) return null;
  const close = (yes: boolean) => {
    useAsked.setState({ asked: undefined });
    asked.answer(yes);
  };
  return (
    <Sheet at="middle" label={asked.title} onClose={() => close(false)}>
      <h2>{asked.title}</h2>
      <p>{asked.text}</p>
      <div className="row end">
        <Button look="plain" onClick={() => close(false)}>
          Cancel
        </Button>
        <Button look="danger" onClick={() => close(true)}>
          {asked.yes}
        </Button>
      </div>
    </Sheet>
  );
}

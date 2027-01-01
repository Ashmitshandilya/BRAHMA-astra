import { AnimatePresence, motion } from 'motion/react';
import { type CSSProperties, useState } from 'react';
import type { AgentQuestion, Approval } from '@shared/types';
import { brahma } from '../bridge';
import { attempt, useAgent, useBrahma, useMission } from '../state';
import { Button } from '../ui/controls';
import { Medallion } from '../ui/Medallion';

/** What an agent may not do without its owner's yes, one thing at a time. Nothing goes on until it is answered. */
export function Approvals() {
  const approvals = useBrahma((state) => state.approvals);
  const [next] = approvals;
  return (
    <div className="approvals" aria-live="assertive">
      <AnimatePresence initial={false} mode="wait">
        {next && (
          <motion.div
            key={next.id}
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.15 } }}
            transition={{ type: 'spring', bounce: 0.18, duration: 0.5 }}
          >
            <One approval={next} />
          </motion.div>
        )}
      </AnimatePresence>
      {approvals.length > 1 && <p className="aside">{approvals.length - 1} more after this</p>}
    </div>
  );
}

function One({ approval }: { approval: Approval }) {
  const { id, agentId, missionId, title, detail, options, questions } = approval;
  const agent = useAgent(agentId);
  const mission = useMission(missionId);
  const answer = (optionId: string) => void attempt(brahma.answerApproval(id, { optionId }));
  return (
    <section className="approval" style={{ '--hue': agent?.hue } as CSSProperties} aria-label={title}>
      {agent && <Medallion agent={agent} size={36} glow="needs-you" />}
      <div>
        <h3>{title}</h3>
        {mission && <small>For “{mission.title}”</small>}
        {detail && <pre>{detail}</pre>}
        {questions ? (
          <Questions questions={questions} onAnswer={(answers) => void attempt(brahma.answerApproval(id, { answers }))} />
        ) : (
          <div className="row">
            {options.map((option) => (
              <Button key={option.id} look={option.tone === 'allow' ? 'main' : option.tone === 'deny' ? 'plain' : 'soft'} onClick={() => answer(option.id)}>
                {option.label}
              </Button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** An agent's own questions, each with the answers it suggests and room for another one. */
function Questions({ questions, onAnswer }: { questions: AgentQuestion[]; onAnswer: (answers: Record<string, string>) => void }) {
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});

  const pick = ({ question, multiple }: AgentQuestion, label: string) =>
    setChosen((now) => {
      const before = now[question] ?? [];
      const next = before.includes(label) ? before.filter((one) => one !== label) : multiple ? [...before, label] : [label];
      return { ...now, [question]: next };
    });
  const answers = Object.fromEntries(
    questions.map(({ question }) => [question, [...(chosen[question] ?? []), typed[question]?.trim()].filter(Boolean).join(', ')]),
  );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onAnswer(answers);
      }}
    >
      {questions.map((question) => (
        <fieldset key={question.question}>
          <legend>{question.question}</legend>
          {question.options.map(({ label, description }) => (
            <button key={label} type="button" className="answer" aria-pressed={chosen[question.question]?.includes(label) ?? false} onClick={() => pick(question, label)}>
              <b>{label}</b>
              {description && <small>{description}</small>}
            </button>
          ))}
          <input
            className="field"
            placeholder="Something else"
            aria-label={`Another answer to: ${question.question}`}
            value={typed[question.question] ?? ''}
            onChange={(event) => setTyped((now) => ({ ...now, [question.question]: event.target.value }))}
          />
        </fieldset>
      ))}
      <Button look="main" type="submit" disabled={Object.values(answers).some((answer) => !answer)}>
        Answer
      </Button>
    </form>
  );
}

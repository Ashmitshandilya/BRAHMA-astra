import { ArrowUpRight, Check, Copy, X } from 'lucide-react';
import { motion } from 'motion/react';
import type { CSSProperties } from 'react';
import { go, useAgent, useBrahma, useMission } from '../state';
import { Button, IconButton, useCopy } from '../ui/controls';
import { Medallion } from '../ui/Medallion';
import { Prose } from '../ui/Prose';

/** One agent's report, next to what Brahma says about it. */
export function Reader({ missionId, stepId }: { missionId: string; stepId: string }) {
  const mission = useMission(missionId);
  const step = mission?.steps.find(({ id }) => id === stepId);
  const agent = useAgent(step?.agentId);
  const [copied, copy] = useCopy();
  const close = () => useBrahma.setState({ reading: undefined });
  if (!mission || !step?.report || !agent) return null;
  return (
    <motion.aside
      key={stepId}
      className="reader"
      aria-label={`Report from ${agent.name}`}
      style={{ '--hue': agent.hue } as CSSProperties}
      initial={{ opacity: 0, x: -28 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      transition={{ type: 'spring', bounce: 0, duration: 0.45 }}
      onKeyDown={(event) => event.key === 'Escape' && close()}
    >
      <header>
        <Medallion agent={agent} size={40} />
        <div>
          <h2>{step.title}</h2>
          <small>Report from {agent.name}</small>
        </div>
        <IconButton label={copied ? 'Copied' : 'Copy the report'} tip="below" onClick={() => copy(step.report!)}>
          {copied ? <Check size={17} /> : <Copy size={17} />}
        </IconButton>
        <IconButton label="Close" tip="below" onClick={close} autoFocus>
          <X size={18} />
        </IconButton>
      </header>
      <div className="reader-text">
        <Prose text={step.report} />
      </div>
      {step.threadId && (
        <footer>
          <Button look="plain" icon={<ArrowUpRight size={16} />} onClick={() => go({ page: 'agent', id: agent.id, threadId: step.threadId })}>
            See how {agent.name} got there
          </Button>
        </footer>
      )}
    </motion.aside>
  );
}

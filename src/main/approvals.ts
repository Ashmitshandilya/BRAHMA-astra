import { randomUUID } from 'node:crypto';
import type { Approval, ApprovalAnswer } from '@shared/types';
import type { Bus } from './bus';

interface Waiting {
  approval: Approval;
  answer(answer: ApprovalAnswer): void;
}

/** Everything that is waiting for the owner, from every agent, in one place. */
export class Approvals {
  private waiting = new Map<string, Waiting>();

  constructor(private bus: Bus) {}

  list(): Approval[] {
    return [...this.waiting.values()].map(({ approval }) => approval);
  }

  /** Resolves when the owner answers. An aborted request counts as a no. */
  ask(draft: Omit<Approval, 'id' | 'at'>, signal: AbortSignal): Promise<ApprovalAnswer> {
    const approval: Approval = { ...draft, id: randomUUID(), at: Date.now() };
    return new Promise((resolve) => {
      const finish = (answer: ApprovalAnswer) => {
        if (!this.waiting.delete(approval.id)) return;
        signal.removeEventListener('abort', giveUp);
        this.bus.emit({ type: 'approval-closed', id: approval.id });
        resolve(answer);
      };
      const giveUp = () => finish({});
      this.waiting.set(approval.id, { approval, answer: finish });
      if (signal.aborted) return giveUp();
      signal.addEventListener('abort', giveUp, { once: true });
      this.bus.emit({ type: 'approval', approval });
    });
  }

  answer(id: string, answer: ApprovalAnswer): void {
    this.waiting.get(id)?.answer(answer);
  }
}

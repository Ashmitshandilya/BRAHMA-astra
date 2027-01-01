import type { ApiMethod, Bridge, Calls } from '@shared/api';
import type { Problem } from '@shared/types';

declare global {
  interface Window {
    brahma: Bridge;
  }
}

/** Something went wrong, in words its owner can use. */
export class Failure extends Error {
  constructor(readonly problem: Problem) {
    super(problem.title);
  }
}

/** Every call the window can make, each one a promise that fails with a readable problem. */
export const brahma = new Proxy({} as Calls, {
  get: (_, method: ApiMethod) => async (...args: unknown[]) => {
    const answer = await window.brahma.call(method, args);
    if (!answer.ok) throw new Failure(answer.problem);
    return answer.value;
  },
});

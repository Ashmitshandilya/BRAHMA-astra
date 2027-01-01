import type { Agent, Billing, Mission } from '@shared/types';

export function greeting(hour = new Date().getHours()): string {
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const DAY = 86_400_000;

export const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function dayOf(at: number): string {
  const day = new Date(at);
  const today = new Date();
  if (day.toDateString() === today.toDateString()) return 'Today';
  if (day.toDateString() === new Date(today.getTime() - DAY).toDateString()) return 'Yesterday';
  const year = day.getFullYear() === today.getFullYear() ? undefined : 'numeric';
  return day.toLocaleDateString([], { day: 'numeric', month: 'long', year });
}

/** A moment in the past, as short as it can be said. */
export const when = (at: number): string => (dayOf(at) === 'Today' ? clock(at) : dayOf(at));

export function lasting(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min ${seconds % 60} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** “Muse, Claude and ChatGPT” */
export const list = (names: string[]): string => new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(names);

/** “find-leads” the way people would write it: “Find leads”. */
export const titled = (skill: string): string => (skill.charAt(0).toUpperCase() + skill.slice(1)).replaceAll('-', ' ');

export const BILLING: Record<Billing, string> = {
  plan: 'Uses your plan',
  'per-use': 'Billed per use',
  free: 'Free',
};

/** How an agent is doing when it has no work, in a few words. */
export function condition(agent: Agent): string {
  switch (agent.health.state) {
    case 'ready':
      return agent.onBench ? 'On the bench' : agent.role;
    case 'checking':
      return 'Checking…';
    case 'missing':
      return 'Not installed';
    case 'signed-out':
      return 'Signed out';
    case 'needs-key':
      return 'Needs a key';
    case 'unreachable':
      return 'Can’t be reached';
    case 'off':
      return agent.found ? 'Found on this PC' : 'Not connected';
  }
}

/** Where a task stands, in a sentence. */
export function standing(mission: Mission): string {
  const reported = mission.steps.filter((step) => step.status === 'reported').length;
  switch (mission.status) {
    case 'proposed':
      return 'Waiting for your go-ahead';
    case 'working':
      return `${reported} of ${mission.steps.length} reports in`;
    case 'stuck':
      return 'Stuck until you decide';
    case 'reading':
      return 'Reading the reports';
    case 'done':
      return mission.endedAt ? `Done in ${lasting(mission.endedAt - mission.createdAt)}` : 'Done';
    case 'stopped':
      return mission.steps.some((step) => step.startedAt) ? 'Stopped' : 'Not started';
  }
}

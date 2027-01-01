import type { Agent, Mission } from '@shared/types';
import { shorten } from '../threads';

/*
 * What Brahma does before any AI is connected: it shows how the work moves, and says at every turn that
 * none of it is real. The text goes through the same path as a real brain's answer.
 */

const ROLES: [id: string, words: RegExp, step: string, why: string][] = [
  ['muse', /research|compar|find|analy|which|best|market|lead|option|look into|should i/i, 'Look into it and compare the options', 'Analysis comes first'],
  ['claude', /build|make|create|write|design|draft|plan|page|site|app|brief|report|present/i, 'Build the result', 'Claude builds'],
  ['claude-code', /code|bug|repo|fix|test|refactor|script|deploy/i, 'Make the change in the project', 'It works inside projects'],
];

export function demoAnswer(request: string, agents: Agent[], waits: boolean): string {
  const open = new Set(agents.filter((agent) => !agent.onBench).map((agent) => agent.id));
  const chosen = ROLES.filter(([id, words]) => open.has(id) && words.test(request));
  if (chosen.length === 0) {
    return 'I’m in demo mode, so I can’t think about that yet. Connect an AI from its channel and I’ll answer properly.\n\nTo see how work moves between the agents, give me a task such as “Compare three standing desks and write a one-page brief”.';
  }
  const steps = chosen.map(([agent, , title, why], index) => ({
    id: String(index + 1),
    agent,
    title,
    why,
    brief: `Demo step. With a real connection, this is where Brahma would write a full brief for: ${request}`,
    after: index ? [String(index)] : [],
  }));
  const plan = JSON.stringify({ title: shorten(request), steps });
  return `This is a demo plan. It shows who would do what, and nothing real will happen. ${waits ? 'Shall I play it through?' : 'Playing it through now.'}\n\n\`\`\`brahma-plan\n${plan}\n\`\`\`\n`;
}

export function demoReport(agent: Agent, about: string): string {
  return `**Demo report. Nothing was really done.**\n\n${agent.name} isn’t connected, so this only shows where its answer on “${about.replace(/\s+/g, ' ').slice(0, 90)}” would appear: the result first, then what matters, what is uncertain, and the next step it would take.`;
}

export function demoDigest(mission: Mission, nameOf: (id: string) => string): string {
  const lines = mission.steps.map((step) => `- **${nameOf(step.agentId)}**, ${step.title.toLowerCase()}: demo report, no real findings.`);
  return `That was the demo from start to finish. With real agents connected, I would now tell you what they found, where they disagree and what I’d do next.\n\n${lines.join('\n')}`;
}

/** Writes text out at a readable pace, the way a real answer streams in. */
export async function typeOut(text: string, signal: AbortSignal, say: (text: string) => void): Promise<void> {
  for (const word of text.match(/\s*\S+|\s+$/g) ?? []) {
    signal.throwIfAborted();
    say(word);
    await new Promise((resolve) => setTimeout(resolve, 18));
  }
}

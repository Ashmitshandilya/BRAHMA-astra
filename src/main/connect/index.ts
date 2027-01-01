import type { ConnectionKind } from '@shared/types';
import { acpAgent } from './acp';
import { anthropic } from './anthropic';
import { claudeCode } from './claude-code';
import { codex } from './codex';
import type { Connector } from './connector';
import { museCode } from './muse-code';
import { ollama } from './ollama';
import { openai } from './openai';

/** A hand-off has no connector: its owner carries the brief over and brings the answer back. */
const connectors: Record<Exclude<ConnectionKind, 'handoff'>, Connector> = {
  'claude-code': claudeCode,
  'claude-code-key': claudeCode,
  'muse-code': museCode,
  acp: acpAgent,
  anthropic,
  codex,
  ollama,
  openai,
};

export function connectorFor(kind: ConnectionKind): Connector | undefined {
  return kind === 'handoff' ? undefined : connectors[kind];
}

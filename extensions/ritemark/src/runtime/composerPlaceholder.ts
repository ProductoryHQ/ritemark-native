import type { AgentId } from '../agent/types';
import { RUNTIME_LABELS } from './availability';

export function askPlaceholder(runtimeId: AgentId): string {
  return `Ask ${RUNTIME_LABELS[runtimeId]}… (@ for a role, / for commands)`;
}

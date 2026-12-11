import { LedgerError } from './fenced';

export type UnknownOutcomePolicy = 'resend' | 'outcome-unknown';

export interface StageDefinition {
  readonly name: string;
  readonly onUnknownOutcome: UnknownOutcomePolicy;
}

const stages = new Map<string, StageDefinition>();

export function defineStage(def: { name: string; onUnknownOutcome: UnknownOutcomePolicy }): StageDefinition {
  if (typeof def !== 'object' || def === null) {
    throw new LedgerError('invalid_input', 'stage definition must be an object');
  }
  const { name, onUnknownOutcome } = def as { name: unknown; onUnknownOutcome: unknown };
  if (typeof name !== 'string' || name.length === 0) {
    throw new LedgerError('invalid_input', 'stage name must be a non-empty string');
  }
  if (onUnknownOutcome !== 'resend' && onUnknownOutcome !== 'outcome-unknown') {
    throw new LedgerError('invalid_input', `stage ${name} needs onUnknownOutcome 'resend' or 'outcome-unknown'`);
  }
  const existing = stages.get(name);
  if (existing !== undefined) {
    if (existing.onUnknownOutcome !== onUnknownOutcome) {
      throw new LedgerError('invalid_input', `stage ${name} already declared with a different policy`);
    }
    return existing;
  }
  const created: StageDefinition = Object.freeze({ name, onUnknownOutcome });
  stages.set(name, created);
  return created;
}

export function requireStage(name: unknown): StageDefinition {
  const found = typeof name === 'string' ? stages.get(name) : undefined;
  if (found === undefined) {
    throw new LedgerError('unknown_stage', `unknown stage: ${typeof name === 'string' ? name : typeof name}`);
  }
  return found;
}

import type { NotSentReason } from '../pdf-bridge/repair';
import type { RegisteredRun } from './registry';

/** How many flagged strings of a run never reached the model, and for which reason; the reasons add up to `count`. */
export interface NotSentReport {
  count: number;
  reasons: Partial<Record<NotSentReason, number>>;
}

/** One entry per text (the bridge writes a text once), so a repeated string is not counted twice. */
export function notSentReport(run: Pick<RegisteredRun, 'notSent'>): NotSentReport {
  const reasons: Partial<Record<NotSentReason, number>> = {};
  for (const reason of run.notSent.values()) reasons[reason] = (reasons[reason] ?? 0) + 1;
  return { count: run.notSent.size, reasons };
}

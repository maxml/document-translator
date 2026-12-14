import type { IntakeStatus } from './intake.port';

export interface StatusView {
  id: string;
  state: string;
  percent: number | null;
  units: { done: number; dead: number; total: number };
  source_language: string | null;
  source_language_origin: 'user' | 'detected' | null;
  error_code: string | null;
  improved_blocks: number;
  low_confidence: boolean;
  low_confidence_count: number;
  /**
   * The parts a PDF job kept in the source language (their source text) and how many are not listed (past the list's
   * cap, or a kept part with no text to show); null for a job without such a list. `items.length + omitted` is `low_confidence_count` of a PDF job.
   */
  kept_strings: { items: Array<{ text: string; truncated: boolean }>; omitted: number } | null;
  /**
   * How many strings of a PDF job the deterministic check flagged and the model never saw, and why (reason names to
   * counts, adding up to `count`): those strings stay as the engine wrote them. Null for a job without the count.
   */
  flagged_not_sent: { count: number; reasons: Record<string, number> } | null;
  last_event: { seq: number; kind: string; state: string | null } | null;
  links: { self: string; output: string; improvements: string };
}

/** Renders the rows the port read; percent is absent while no unit exists yet. */
export function statusView(id: string, status: IntakeStatus): StatusView {
  let total = 0;
  let done = 0;
  let dead = 0;
  for (const group of status.units) {
    total += group.count;
    if (group.state === 'done') done += group.count;
    if (group.state === 'dead') dead += group.count;
  }
  // A job without units (a PDF job) shows its strings: answered of asked so far. The total is not final while the engine
  // may still ask, so no percentage is shown until the job has succeeded.
  const byStrings = total === 0 && status.strings.asked > 0;
  if (byStrings) {
    total = status.strings.asked;
    done = status.strings.answered;
  }
  return {
    id,
    state: status.state,
    percent: total === 0 || (byStrings && status.state !== 'succeeded') ? null : status.state === 'succeeded' ? 100 : Math.floor((done * 100) / total),
    units: { done, dead, total },
    source_language: status.sourceLanguage,
    source_language_origin: status.sourceLanguageOrigin,
    error_code: status.errorCode,
    improved_blocks: status.improvedBlocks,
    low_confidence: status.lowConfidence,
    low_confidence_count: status.lowConfidenceCount,
    kept_strings: status.keptStrings,
    flagged_not_sent: status.flaggedNotSent,
    last_event: status.lastEvent,
    links: { self: `/jobs/${id}`, output: `/jobs/${id}/output`, improvements: `/jobs/${id}/improvements` },
  };
}

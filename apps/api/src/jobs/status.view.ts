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
  return {
    id,
    state: status.state,
    percent: total === 0 ? null : status.state === 'succeeded' ? 100 : Math.floor((done * 100) / total),
    units: { done, dead, total },
    source_language: status.sourceLanguage,
    source_language_origin: status.sourceLanguageOrigin,
    error_code: status.errorCode,
    improved_blocks: status.improvedBlocks,
    low_confidence: status.lowConfidence,
    low_confidence_count: status.lowConfidenceCount,
    last_event: status.lastEvent,
    links: { self: `/jobs/${id}`, output: `/jobs/${id}/output`, improvements: `/jobs/${id}/improvements` },
  };
}

import { EngineError } from './errors';
import type { DetectResult, LanguageEntry } from './types';

// A sample shorter than this is never sent to the engine.
export const MIN_DETECT_LENGTH = 20;

export interface DetectCandidate {
  language: string;
  confidence: number;
}

function malformed(): EngineError {
  return new EngineError('engine_bad_output', 'the engine detection answer is malformed');
}

export function parseCandidates(value: unknown): DetectCandidate[] {
  if (!Array.isArray(value)) {
    throw malformed();
  }
  const result: DetectCandidate[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) {
      throw malformed();
    }
    const record = item as Record<string, unknown>;
    const language = record['language'];
    const confidence = record['confidence'];
    if (
      typeof language !== 'string' ||
      typeof confidence !== 'number' ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 100
    ) {
      throw malformed();
    }
    result.push({ language, confidence });
  }
  return result;
}

export function pickDetected(
  candidates: readonly DetectCandidate[],
  languages: readonly LanguageEntry[],
): DetectResult {
  let best: DetectCandidate | undefined;
  for (const candidate of candidates) {
    if (best === undefined || candidate.confidence > best.confidence) {
      best = candidate;
    }
  }
  if (best === undefined) {
    return { status: 'undetermined' };
  }
  const language = best.language;
  if (!languages.some((entry) => entry.code === language)) {
    return { status: 'undetermined' };
  }
  return { status: 'detected', language, confidence: best.confidence };
}

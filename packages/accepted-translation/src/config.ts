import { readSlice, translateSlice } from '@document-translator/config';
import { AcceptedTranslationError } from './errors';

/** The thresholds of the length-ratio guard. Defined once, in the translate slice of the config package. */
export interface Thresholds {
  readonly minInputChars: number;
  readonly floor: number;
  readonly ceiling: number;
  readonly lowConfidenceShare: number;
}

/**
 * Reads the thresholds from an environment. A value outside its range throws an error that names the
 * variable, so the process stops at start.
 */
export function loadThresholds(env: Record<string, string | undefined>): Thresholds {
  const values = readSlice(translateSlice, env);
  return Object.freeze({
    minInputChars: values.LENGTH_RATIO_MIN_INPUT_CHARS,
    floor: values.LENGTH_RATIO_FLOOR,
    ceiling: values.LENGTH_RATIO_CEILING,
    lowConfidenceShare: values.LOW_CONFIDENCE_SHARE,
  });
}

let started: Thresholds | undefined;

/**
 * The start-up step of a service that checks translations: reads and validates all four thresholds at once
 * (a missing, empty or out-of-range one throws an error that names the variable) and keeps them for the process.
 * Call it before the first block is processed; a failed start leaves nothing started.
 */
export function startThresholds(env: Record<string, string | undefined> = process.env): Thresholds {
  started = undefined;
  started = loadThresholds(env);
  return started;
}

/** The thresholds of this process, as startThresholds read them. They are never read lazily from the environment. */
export function processThresholds(): Thresholds {
  if (started === undefined) throw new AcceptedTranslationError('invalid_thresholds', 'the thresholds were not started: call startThresholds at start-up');
  return started;
}

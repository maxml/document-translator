import { readSlice, translateSlice } from '@document-translator/config';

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

let fromProcess: Thresholds | undefined;

/** The thresholds of this process, read once from process.env. */
export function processThresholds(): Thresholds {
  fromProcess ??= loadThresholds(process.env);
  return fromProcess;
}

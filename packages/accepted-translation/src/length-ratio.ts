import { AcceptedTranslationError } from './errors';
import type { RejectionReason } from './errors';
import type { Thresholds } from './config';

export type LengthVerdict =
  | { readonly ok: true; readonly ratio: number }
  | { readonly ok: false; readonly reason: Extract<RejectionReason, 'empty_output' | 'output_too_short' | 'output_too_long'>; readonly ratio: number };

const length = (text: string): number => Array.from(text).length;

/**
 * The one function that reports bad output by length. An empty output is bad for any input. An input of at
 * least `minInputChars` characters is bad when the output is shorter than `floor` times the input or longer
 * than `ceiling` times it. An input under the size is never judged by ratio.
 */
export function judgeLength(input: string, output: string, thresholds: Thresholds): LengthVerdict {
  if (typeof input !== 'string' || typeof output !== 'string') throw new AcceptedTranslationError('invalid_input');
  const inputLength = length(input.trim());
  const outputLength = length(output.trim());
  const ratio = inputLength === 0 ? 1 : outputLength / inputLength;
  if (outputLength === 0) return { ok: false, reason: 'empty_output', ratio: 0 };
  if (inputLength < thresholds.minInputChars) return { ok: true, ratio };
  if (ratio < thresholds.floor) return { ok: false, reason: 'output_too_short', ratio };
  if (ratio > thresholds.ceiling) return { ok: false, reason: 'output_too_long', ratio };
  return { ok: true, ratio };
}

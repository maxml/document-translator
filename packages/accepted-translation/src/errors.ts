/**
 * The error catalogue of the accepted-translation check. Every rejection carries one of these reason codes
 * and the `{message, next_step}` pair stored here; the translation stage stores the code with the failed
 * block and never stores the rejected text as a translation.
 */
export type RejectionReason =
  | 'empty_output'
  | 'untranslated_output'
  | 'output_too_short'
  | 'output_too_long'
  | 'numbers_changed'
  | 'units_changed'
  | 'identifiers_changed'
  | 'urls_changed'
  | 'code_changed'
  | 'placeholders_changed'
  | 'protected_span_lost'
  | 'markdown_structure_broken';

export type AcceptedTranslationErrorCode =
  | RejectionReason
  | 'invalid_input'
  | 'unknown_language'
  | 'stale_source'
  | 'not_accepted_translation'
  | 'invalid_thresholds';

export const acceptedTranslationMessages: Record<AcceptedTranslationErrorCode, { message: string; next_step: string }> = {
  empty_output: {
    message: 'The engine answer is empty or holds only white space.',
    next_step: 'Keep the block as untranslated, retry the engine once, and flag the block if the answer is still empty.',
  },
  untranslated_output: {
    message: 'The engine answer is the source text copied back or is written in the script of the source language.',
    next_step: 'Retry the block; if the answer is still untranslated, flag the block and keep the source text visible.',
  },
  output_too_short: {
    message: 'The engine answer is much shorter than the source text, so part of the text is probably missing.',
    next_step: 'Retry the block in smaller units; if the answer is still short, flag the block.',
  },
  output_too_long: {
    message: 'The engine answer is much longer than the source text, so text was probably invented or repeated.',
    next_step: 'Retry the block in smaller units; if the answer is still long, flag the block.',
  },
  numbers_changed: {
    message: 'A number of the source text is missing from the answer, or the answer holds a number the source does not have.',
    next_step: 'Do not store the answer; retry the block or repair the listed numbers and pass the result through the check again.',
  },
  units_changed: {
    message: 'A unit symbol of the source text is missing from the answer, or the answer holds a unit the source does not have.',
    next_step: 'Do not store the answer; retry the block or repair the listed units and pass the result through the check again.',
  },
  identifiers_changed: {
    message: 'An identifier of the source text (a name with digits, a version, a part number) was changed, cut or dropped.',
    next_step: 'Do not store the answer; retry the block or restore the listed identifiers and pass the result through the check again.',
  },
  urls_changed: {
    message: 'A link or an address of the source text was changed, dropped or added.',
    next_step: 'Do not store the answer; restore the listed links and pass the result through the check again.',
  },
  code_changed: {
    message: 'A code span of the source text was changed, translated or dropped.',
    next_step: 'Do not store the answer; restore the listed code spans and pass the result through the check again.',
  },
  placeholders_changed: {
    message: 'A placeholder or a tag of the source text is missing from the answer or was changed.',
    next_step: 'Do not store the answer; restore the listed placeholders and pass the result through the check again.',
  },
  protected_span_lost: {
    message: 'A stretch of text that the format adapter marked as protected is not in the answer unchanged.',
    next_step: 'Do not store the answer; restore the listed spans and pass the result through the check again.',
  },
  markdown_structure_broken: {
    message: 'A Markdown marker of the source text (heading, list, quote, table row, fence, emphasis or link syntax) was changed or lost.',
    next_step: 'Do not store the answer; restore the listed markers and pass the result through the check again.',
  },
  invalid_input: {
    message: 'The block, the language or the answer given to the check has the wrong type.',
    next_step: 'Give the check a block of a document, a language code and the answer as a string.',
  },
  unknown_language: {
    message: 'The target language is not a valid language code.',
    next_step: 'Give a language code such as uk, en or de.',
  },
  stale_source: {
    message: 'The accepted translation was made from a source text that is not the text of this block.',
    next_step: 'Run the check again against the current block before attaching its translation.',
  },
  not_accepted_translation: {
    message: 'The value is not an accepted translation.',
    next_step: 'Obtain the value from acceptTranslation; it is the only producer.',
  },
  invalid_thresholds: {
    message: 'The thresholds given to the check are not valid.',
    next_step: 'Read them with loadThresholds from the translate configuration slice.',
  },
};

export class AcceptedTranslationError extends Error {
  readonly code: AcceptedTranslationErrorCode;
  readonly next_step: string;

  constructor(code: AcceptedTranslationErrorCode, detail?: string) {
    const entry = acceptedTranslationMessages[code];
    super(detail ? `${entry.message} (${detail})` : entry.message);
    this.name = 'AcceptedTranslationError';
    this.code = code;
    this.next_step = entry.next_step;
  }
}

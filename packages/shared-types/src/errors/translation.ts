import messages from './translation.messages.json';

// `source_language_required` belongs to the intake catalogue (one declaration per code); prepare uses it too.
export const TRANSLATION_ERROR_CODES = [
  'empty_document',
  'translation_output_failed',
  'document_breaks_engine',
] as const;

export type TranslationErrorCode = (typeof TRANSLATION_ERROR_CODES)[number];

const MESSAGES: Record<TranslationErrorCode, { message: string; next_step: string }> = messages;

export function translationErrorMessage(code: TranslationErrorCode): string {
  return MESSAGES[code].message;
}

export function translationErrorNextStep(code: TranslationErrorCode): string {
  return MESSAGES[code].next_step;
}
